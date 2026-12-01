"""在隔离的云仪数据库执行课程，按同一个用户消息恢复；导出实际请求轨迹。"""

import hashlib
import json
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from yunyi_core.providers import Providers, Vault
from yunyi_core.storage import setting

from .lessons import Preference


class ReadOnlyConfig:
    def __init__(self, database):
        self.uri = Path(database).resolve().as_uri() + "?mode=ro"

    @contextmanager
    def connect(self):
        with closing(sqlite3.connect(self.uri, uri=True)) as db:
            db.row_factory = sqlite3.Row
            yield db


class SelectedKey:
    """仅允许 Providers.answer 按所选供应商身份取密钥。"""
    def __init__(self, vault, provider_id):
        self.vault = vault
        self.provider_id = provider_id

    def get(self, key):
        if key != self.provider_id:
            raise ValueError("验收只允许使用选定供应商。")
        return self.vault.get(key)


def selected_model(database):
    config = ReadOnlyConfig(database)
    with config.connect() as db:
        choice = setting(db, "model")
        namespace = setting(db, "vault")
        if not choice or not namespace:
            raise ValueError("请先在云仪设置中选择默认供应商与模型。")
    providers = Providers(config, SelectedKey(Vault("yunyi/" + namespace), choice["id"]))
    return choice, lambda prompt: providers.answer(prompt, choice["id"], choice["model"])


@contextmanager
def exclusive_run(directory):
    # SQLite 的进程锁会随退出自动释放，第二个恢复进程不能把正在处理的提问标记为中断。
    with closing(sqlite3.connect(directory / "run-lock.sqlite3", timeout=0)) as lock:
        lock.execute("BEGIN EXCLUSIVE")
        yield


class Classroom:
    def __init__(self, service, directory, design, answer):
        self.service = service
        self.directory = directory
        self.design = design
        self.model_answer = answer
        self.active = None
        self.service.chat.providers = self
        with self.service.store.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS course_step (
                    label TEXT PRIMARY KEY, signature TEXT NOT NULL, after_id INTEGER NOT NULL,
                    done INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS course_attempt (
                    id INTEGER PRIMARY KEY, label TEXT NOT NULL, user_id INTEGER NOT NULL,
                    prompt TEXT NOT NULL, model TEXT NOT NULL, raw TEXT, error TEXT
                );
            """)

    def answer(self, prompt):
        with self.service.store.connect() as db:
            uid, = db.execute("SELECT id FROM message WHERE role='用户' AND body=? AND status='发送中'",
                              (self.active.text,)).fetchone()
            # 若前一进程在网络返回与核心提交之间中断，保留该次已发出的轨迹。
            db.execute("UPDATE course_attempt SET error=? WHERE user_id=? AND error IS NULL",
                       ("上次尝试中断，未提交答复", uid))
            attempt = db.execute(
                "INSERT INTO course_attempt(label,user_id,prompt,model) VALUES(?,?,?,?)",
                (self.active.label, uid, prompt, self.design["model"]),
            ).lastrowid
        try:
            raw = self.model_answer(prompt)
        except Exception as exc:
            with self.service.store.connect() as db:
                db.execute("UPDATE course_attempt SET error=? WHERE id=?", (type(exc).__name__, attempt))
            raise
        with self.service.store.connect() as db:
            db.execute("UPDATE course_attempt SET raw=? WHERE id=?", (raw, attempt))
        return raw

    def _ask(self, question, after_id):
        with self.service.store.connect() as db:
            existing = db.execute("SELECT id,status,body FROM message WHERE role='用户' AND id>? ORDER BY id LIMIT 1",
                                  (after_id,)).fetchone()
        if existing and existing["body"] != question.text:
            raise ValueError(f"{question.label} 在指定位置的原题不符，请核查该课堂目录。")
        if existing and existing["status"] == "完成":
            return
        self.active = question
        if existing:
            uid = existing["id"]
            self.service.handlers["chat.retry"](uid)
        else:
            uid = self.service.handlers["chat.send"](question.text)["id"]
        with self.service.store.connect() as db:
            status, detail = db.execute("SELECT status,detail FROM message WHERE id=?", (uid,)).fetchone()
            if status != "完成":
                error = json.loads(detail or "{}").get("error", status)
                db.execute("UPDATE course_attempt SET error=? WHERE user_id=? AND error IS NULL", (error, uid))
        if status != "完成":
            raise RuntimeError(f"{question.label} 的消息 #{uid} 未完成：{error}。使用 --resume 重试原题。")

    def run(self, steps):
        try:
            for step in steps:
                memory = isinstance(step, Preference)
                value = f"{self.design['new_pref']}/{step.enabled}" if memory else step.text
                signature = hashlib.sha256(value.encode()).hexdigest()
                with self.service.store.connect() as db:
                    # 先记下本轮在时间线的起点。同一文字可以在课程末再次提问，必须是新的逻辑轮次。
                    db.execute("""
                        INSERT OR IGNORE INTO course_step(label,signature,after_id)
                        SELECT ?,?,COALESCE(MAX(id),0) FROM message
                    """, (step.label, signature))
                    saved = db.execute("SELECT * FROM course_step WHERE label=?", (step.label,)).fetchone()
                    if signature != saved["signature"]:
                        raise ValueError(f"{step.label} 的课程内容发生变化，请使用新目录。")
                if saved["done"]:
                    continue
                print(step.label, flush=True)
                if memory:
                    row, = self.service.timeline()["memories"]
                    if (row["rule"], bool(row["enabled"])) != (self.design["new_pref"], step.enabled):
                        self.service.handlers["memory.save"](self.design["new_pref"], id=row["id"], enabled=step.enabled)
                else:
                    self._ask(step, saved["after_id"])
                with self.service.store.connect() as db:
                    db.execute("UPDATE course_step SET done=1 WHERE label=?", (step.label,))
        finally:
            self.export()

    def export(self):
        streams = {"outbound": [], "calls": [], "attempts": []}
        with self.service.store.connect() as db:
            for row in db.execute("""
                SELECT t.*, m.id AS aid, m.body, m.detail FROM course_attempt t
                LEFT JOIN message m ON m.reply_to=t.user_id ORDER BY t.id
            """):
                request = {key: row[key] for key in ("label", "user_id", "prompt", "model")}
                streams["outbound"].append(request)
                if row["error"]:
                    streams["attempts"].append({**request, "error": row["error"]})
                elif row["aid"] and row["raw"]:
                    parts = json.loads(row["detail"] or "{}").get("components", [])
                    streams["calls"].append({**request, "raw": row["raw"], "assistant_id": row["aid"],
                                             "body": row["body"], "components": parts})
        for name, records in streams.items():
            temporary = self.directory / (name + ".jsonl.tmp")
            with temporary.open("w", encoding="utf-8") as stream:
                for record in records:
                    stream.write(json.dumps(record, ensure_ascii=False) + "\n")
            temporary.replace(self.directory / (name + ".jsonl"))
