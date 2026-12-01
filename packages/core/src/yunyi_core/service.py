import re
from threading import Event, Thread
from uuid import uuid4

from .conversation import Conversation, locate, timeline
from .delegation import Delegations
from .followup import Followup
from .providers import Providers, Vault, claude_config
from .storage import Store, setting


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
        self.providers = Providers(self.store, vault)
        self.chat = Conversation(self.store, self.providers, emit)
        self.prs = Followup(self.store, vault, emit)
        self.tasks = Delegations(self.store, emit)
        self.emit = emit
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

    def send(self, text, item=None, reference=None):
        if not isinstance(text, str) or len(text.strip()) > 12000:
            return self.chat.send(text, item, reference)
        delegate = re.fullmatch(r"委托任务\s*[：:]\s*(.*)", text.strip(), re.S)
        if delegate:
            return self.tasks.prepare(delegate[1].strip(), item=item or reference)
        preference = explicit_preference(text)
        if preference:
            if reference and not item:
                with self.store.connect() as db:
                    item, clarification = locate(db, preference, None, reference)
                if clarification:
                    return self.chat.send(text, reference=reference)
            return self.chat.remember(text, preference, item)
        follow = re.fullmatch(
            r"(?:请|帮我|请帮我)?(?:关注|跟进)\s*(?:(?P<repo>[\w.-]+/[\w.-]+))?"
            r"(?:PR\s*)?#?(?P<n>\d+)[\s，,：:；;]+(?P<reason>.+)",
            text.strip(),
            re.I | re.S,
        )
        if follow:
            return self.prs.follow(int(follow["n"]), follow["reason"], follow["repo"])
        return self.chat.send(text, item, reference)

    def timeline(self, at=None):
        with self.store.connect() as db:
            result = timeline(db, at)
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
        self.stop.set()
        self.tasks.close()
