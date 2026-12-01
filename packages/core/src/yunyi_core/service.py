import json
import re
from pathlib import Path
from threading import Event, Thread
from uuid import uuid4

from .agent.runtime import Runtime
from .conversation import Conversation, locate, timeline
from .delegation import Delegations
from .errors import UserError
from .followup import Followup
from .providers import Providers, Vault, claude_config
from .storage import Store, save_setting, setting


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
        self.providers = Providers(self.store, vault)
        self.prs = Followup(self.store, vault, emit)
        self.tasks = Delegations(self.store, emit)
        self.runtime = Runtime(
            self.store,
            vault,
            follow_pr=self.prs.follow,
            prepare_delegation=lambda goal, item: self.tasks.prepare(goal, item=item),
            remember=lambda rule, item, question: self.chat.remember_tool(
                rule, item, question
            ),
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
        path = (path or "").strip()
        if not path:
            with self.store.connect() as db:
                save_setting(db, "workspace", "")
            return {"workspace": ""}
        target = Path(path)
        if not target.is_absolute() or not target.is_dir():
            raise UserError("请选择已存在的本地工作目录。")
        with self.store.connect() as db:
            save_setting(db, "workspace", str(target.resolve()))
        return {"workspace": str(target.resolve())}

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
        if surface["ref"]:
            return surface["approval_state"] == "待确认" and surface["run_state"] == "等待授权"
        return surface["id"].removeprefix("permission:") in pending

    def timeline(self, at=None):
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
        with self.store.connect() as db:
            return {
                **self.providers.settings(),
                "github": self.prs.config(),
                "adapter": setting(db, "adapter", ""),
                "workspace": setting(db, "workspace", ""),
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
