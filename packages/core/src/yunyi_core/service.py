import json
import re
from threading import Event, Thread
from uuid import uuid4

from .agent.runtime import Runtime
from .config import Config
from .conversation import Conversation, locate, timeline
from .delegation import Delegations
from .errors import UserError
from .followup import Followup
from .providers import Providers, Vault, claude_config
from .storage import Store, message, setting


def explicit_preference(text):
    """只将直接向云仪发出的祈使句识别为保存请求。"""
    match = re.fullmatch(
        r"(?:请(?:你)?(?:帮我)?|帮我)?记住\s*[：:，,]?\s*(.+)", text.strip(), re.S
    )
    if not match:
        return None
    rule = match[1].strip()
    if (
        not rule
        or rule[0] in "了的过着吗：:，,"
        or re.search(r"[?？]|什么|怎么|怎样|如何|是否|能否|哪个|哪里|哪些|几次|多少|谁|(?:吗|么)[。！!]*$", rule)
        or re.match(r"一词|这个词|这两个字|(?:请)?(?:不要|别|不用|无需)(?:帮我)?(?:记住|记录|保存)", rule)
    ):
        return None
    return rule


class Service:
    def __init__(self, directory, emit, vault=None, *, defer_polling=False):
        self.store = Store(directory)
        if vault is None:
            # 数据目录可用于独立验收。凭据命名空间随数据库备份，空库获得新标识。
            with self.store.connect() as db:
                db.execute(
                    "INSERT OR IGNORE INTO settings(name,value) VALUES ('vault',json_quote(?))",
                    (str(uuid4()),),
                )
                vault = Vault("yunyi/" + setting(db, "vault"))
        self.emit = emit
        self.config = Config(self.store, vault)
        self.providers = Providers(self.store, vault)
        self.prs = Followup(self.store, vault, emit, config=self.config)
        self.tasks = Delegations(self.store, emit, config=self.config)
        self.runtime = Runtime(
            self.store,
            vault,
            self.config,
            follow_pr=self.prs.follow,
            prepare_delegation=lambda goal, item: self.tasks.prepare(goal, item=item),
            remember=lambda rule, item, question: self.chat.remember_tool(
                rule, item, question
            ),
            memories=lambda: self.chat.memories(),
            revise_memory=lambda id, rule: self.chat.revise_memory(id, rule),
            disable_memory=lambda id: self.chat.disable_memory(id),
        )
        self.chat = Conversation(self.store, self.providers, emit, self.runtime)
        self.stop = Event()
        self.worker = Thread(target=self._poll, daemon=True)
        self.handlers = {
            "status": lambda: {"ready": True},
            "timeline": self.timeline,
            "settings": self.settings,
            "provider.save": self.providers.save,
            "provider.delete": self.providers.delete,
            "provider.select": self.providers.select,
            "provider.test": self.test_provider,
            "provider.preview": lambda: claude_config()[0],
            "github.configure": self.prs.configure,
            "github.follow": self.prs.follow,
            "github.poll": self.prs.poll,
            "reminder.feedback": self.prs.feedback,
            "chat.send": self.send,
            "chat.retry": self.chat.retry,
            "memory.save": self.chat.memory,
            "workspace.configure": self.configure_workspace,
            "config.list": lambda: {"items": self.config.snapshot()},
            "config.submit": self.submit_config,
            "config.secret": self.secret_config,
            "config.undo": lambda change=None: self.config.undo(change),
            "config.cancel": self.cancel_config,
            "config.history": lambda limit=20: {"items": self.config.history(limit)},
            "agent.approve": self.approve,
            "surface.decide": self.decide_surface,
            "agent.cancel": self.cancel,
            "adapter.configure": self.tasks.configure,
            "task.prepare": self.tasks.prepare,
            "task.confirm": self.tasks.confirm,
            "task.permission": self.tasks.decide,
            "task.cancel": lambda id: self.tasks.decide(id),
        }
        if not defer_polling:
            self.start_polling()

    def start_polling(self):
        self.worker.start()

    def configure_workspace(self, path=""):
        return {"workspace": self.config.set("local_workspace", path or "")["value"]}

    def submit_config(self, id, value):
        return self._submit_config(id, value, secret=False)

    def secret_config(self, id, value):
        return self._submit_config(id, value, secret=True)

    def cancel_config(self, id):
        """用户放弃一次配置请求；已结束的实例不可再取消。"""
        with self.config.lock, self.store.connect() as db:
            changed = db.execute(
                """UPDATE surface SET state='已取消',decided=CURRENT_TIMESTAMP
                   WHERE id=? AND kind='config' AND state='待确认'""",
                (id,),
            ).rowcount
        if not changed:
            raise UserError("该配置请求已结束。")
        self.emit("timeline", {})
        return {}

    def _submit_config(self, id, value, secret):
        """配置实例的唯一写入入口。

        值由界面直接提交，不经过模型；核心按实例登记的类型决定接受哪条通道。
        检查与写入共用配置锁，重复提交不会写第二次。
        """
        with self.config.lock:
            with self.store.connect() as db:
                row = db.execute("SELECT * FROM surface WHERE id=?", (id,)).fetchone()
                if row is None or row["kind"] != "config":
                    raise UserError("该配置请求不存在。")
                if row["state"] != "待确认":
                    raise UserError("该配置请求已结束。")
                payload = json.loads(row["payload"] or "{}")
            item = self.config.item(payload.get("item", ""))
            if item.secret != secret:
                raise UserError(
                    "请通过安全输入框提交这项配置。"
                    if item.secret
                    else "这项配置不需要安全输入。"
                )
            result = self.config.set(item.name, value, origin="用户")
            body = (
                f"已保存{item.label}。" if item.secret else self._change_text(item, result)
            )
            with self.store.connect() as db:
                db.execute(
                    """UPDATE surface SET state='已完成',outcome=?,decided=CURRENT_TIMESTAMP,payload=?
                       WHERE id=?""",
                    (
                        "已配置" if result["configured"] else "已清除",
                        json.dumps({**payload, "filled": True}, ensure_ascii=False),
                        id,
                    ),
                )
                if row["message"]:
                    # 原问题已有一条回答，回复位只有一个；配置结果另起一条可回看的记录。
                    message(db, "云仪", body, detail={"config": item.name})
        self.emit("timeline", {})
        return {"item": item.name, "configured": result["configured"]}

    @staticmethod
    def _change_text(item, result):
        if not result["configured"]:
            return f"已清除{item.label}。"
        return f"已设置{item.label}：{result['value']}。"

    def approve(self, run, approval, allow):
        if type(allow) is not bool:
            raise UserError("请选择允许一次或拒绝。")
        return self.chat.resume(run, approval, allow)

    def decide_surface(self, id, allow):
        """交互实例的唯一决定入口；具体处理仍交给原有的执行路径。"""
        if type(allow) is not bool:
            raise UserError("请选择允许一次或拒绝。")
        with self.store.connect() as db:
            row = db.execute("SELECT * FROM surface WHERE id=?", (id,)).fetchone()
            if row is None or row["state"] != "待确认":
                raise UserError("该操作已结束。")
            payload = json.loads(row["payload"] or "{}")
        if "run" in payload:
            return self.chat.resume(payload["run"], payload["tool_call_id"], allow)
        if "task" in payload:
            return self.tasks.decide(payload["task"], payload["permission"], allow)
        raise UserError("该操作无法在这里处理。")

    def cancel(self, run):
        self.runtime.cancel(run)
        self.emit("timeline", {})
        return {}

    def send(self, text, item=None, reference=None):
        if not isinstance(text, str) or len(text.strip()) > 12000:
            return self.chat.send(text, item, reference)
        preference = explicit_preference(text)
        if preference:
            if reference and not item:
                with self.store.connect() as db:
                    item, clarification = locate(db, preference, None, reference)
                if clarification:
                    return self.chat.send(text, reference=reference)
            return self.chat.remember(text, preference, item)
        return self.chat.send(text, item, reference)

    @staticmethod
    def _can_decide(surface, pending):
        """能否操作只取决于权威状态；界面不得自行推导。"""
        if surface["state"] != "待确认":
            return False
        if surface["kind"] == "config":
            return True
        if surface["ref"]:
            return surface["approval_state"] == "待确认" and surface["run_state"] == "等待授权"
        return surface["id"].removeprefix("permission:") in pending

    def _expire_config_surfaces(self):
        """配置实例长时间未被填写后失效，避免旧意图被事后套用。"""
        with self.store.connect() as db:
            db.execute(
                """UPDATE surface SET state='已过期',decided=COALESCE(decided,CURRENT_TIMESTAMP)
                   WHERE kind='config' AND state='待确认'
                   AND created < datetime('now','-60 minutes')"""
            )

    def timeline(self, at=None):
        self._expire_config_surfaces()
        with self.store.connect() as db:
            result = timeline(db, at)
        pending = self.tasks.pending_keys()
        result["surfaces"] = [
            {
                "id": surface["id"],
                "kind": surface["kind"],
                "origin": surface["origin"],
                "message": surface["message"],
                "payload": surface["payload"],
                "state": surface["state"],
                "outcome": surface["outcome"],
                "created": surface["created"],
                "decided": surface["decided"],
                "can_decide": self._can_decide(surface, pending),
            }
            for surface in result["surfaces"]
        ]
        draft = self.chat.streaming
        if draft and any(m["id"] == draft["question"] and m["status"] == "发送中" for m in result["messages"]):
            result["streaming"] = draft
        return result

    def settings(self):
        return {
            **self.providers.settings(),
            "config": self.config.snapshot(),
        }

    def test_provider(self, id, model):
        self.providers.answer("请回复 OK。", id, model)
        return {"connected": True}

    def _poll(self):
        while not self.stop.is_set():
            try:
                self.prs.poll()
            except Exception:
                self.emit("notice", {"text": "GitHub 采集暂时失败，下次将继续。"})
            self.stop.wait(60)

    def close(self):
        if getattr(self, "_closed", False):
            return
        self._closed = True
        self.stop.set()
        self.runtime.close()
        self.tasks.close()
