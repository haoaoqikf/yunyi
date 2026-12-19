"""配置项的清单、校验、写入、审计与撤销。

配置项是代码声明而不是数据驱动：它随能力一起发布和评审，避免出现「配置的配置」。
凭据类配置只经界面提交核心并写入系统凭据存储，值不进入工具参数、实例记录或对话消息。
"""

import re
from dataclasses import dataclass
from pathlib import Path
from threading import RLock
from typing import Callable

from .errors import UserError
from .storage import save_setting, setting

CONFIRM = {"answer": "direct", "long_term": "inline", "boundary": "surface"}
TASK_SECRET = re.compile(r"task_secret:([a-z0-9][a-z0-9-]{0,63})")
MAX_SECRET = 4096


@dataclass(frozen=True)
class Item:
    """一项配置。`field` 是它实际存放的键：普通项在 settings 表，凭据项在系统凭据存储。"""

    name: str
    label: str
    affects: str
    field: str
    form: str | None = None
    secret: bool = False
    hint: str = ""
    options: tuple[str, ...] = ()
    validate: Callable[[str], str] | None = None

    def __post_init__(self):
        if self.affects not in CONFIRM:
            raise ValueError(f"未知的影响面：{self.affects}")
        if self.secret and self.form != "secret":
            raise ValueError(f"凭据类配置必须使用安全输入框：{self.name}")

    @property
    def confirm(self) -> str:
        return CONFIRM[self.affects]


def _workspace(value):
    value = value.strip()
    if not value:
        return ""
    target = Path(value)
    if not target.is_absolute() or not target.is_dir():
        raise UserError("请选择已存在的本地工作目录。")
    return str(target.resolve())


def _download_directory(value):
    value = value.strip()
    if not value:
        return ""
    target = Path(value)
    if not target.is_absolute() or not target.is_dir():
        raise UserError("请选择已存在的下载目录。")
    return str(target.resolve())


def _adapter(value):
    value = value.strip()
    if not value:
        return ""
    exe = Path(value)
    if not exe.is_absolute() or not exe.is_file() or exe.suffix.casefold() != ".exe":
        raise UserError("请选择已安装的独立 ACP 适配器可执行文件。")
    return str(exe)


def _secret(value):
    value = value.strip()
    if not value:
        return ""
    if len(value) > MAX_SECRET or re.search(r"\s", value):
        raise UserError("凭据不能包含空白字符，且最多 4096 个字符。")
    return value


ITEMS = (
    Item(
        "local_workspace",
        "本地工作目录",
        "boundary",
        "workspace",
        form="path",
        hint="文件操作以此目录为范围，通用 PowerShell 从此目录启动。",
        validate=_workspace,
    ),
    Item(
        "acp_adapter",
        "ACP 适配器",
        "boundary",
        "adapter",
        form="path",
        hint="高级覆盖：指定自带的 Claude Code ACP 适配器；留空使用自动发现。",
        validate=_adapter,
    ),
    Item(
        "download_directory", "默认下载与导出目录", "boundary", "download_directory",
        form="path", hint="仅用于交付新文件，不改变项目目录或读写权限。留空恢复系统默认。",
        validate=_download_directory,
    ),
)


def _secret_label(configured):
    return "已配置" if configured else "未配置"


class Config:
    """配置的唯一读写入口。所有写入都经过校验、记账，并可撤销。"""

    def __init__(self, store, vault, items=ITEMS):
        self.store = store
        self.vault = vault
        self.lock = RLock()
        self.items = tuple(items)

    # ---- 读取 ----

    def item(self, name):
        for item in self.items:
            if item.name == name:
                return item
        if TASK_SECRET.fullmatch(name):
            return Item(name, "后台任务凭据", "boundary", name, form="secret",
                        secret=True, hint="凭据仅在对应脚本的进程环境中提供。",
                        validate=_secret)
        raise UserError(f"没有名为 {name} 的配置项。")

    def _state(self, db, item):
        if item.secret:
            configured = bool(self.vault.get(item.field))
            return {"value": "", "configured": configured}
        value = setting(db, item.field, "") or ""
        return {"value": value, "configured": bool(value)}

    def snapshot(self):
        with self.store.connect() as db:
            return [self._view(db, item) for item in self.items]

    def _view(self, db, item):
        state = self._state(db, item)
        return {
            "name": item.name,
            "label": item.label,
            "affects": item.affects,
            "confirm": item.confirm,
            "form": item.form,
            "secret": item.secret,
            "options": list(item.options),
            "hint": item.hint,
            "configured": state["configured"],
            "value": state["value"],
        }

    def get(self, name):
        with self.store.connect() as db:
            return self._view(db, self.item(name))

    def summary(self, limit=20):
        """注入运行指令的配置摘要：只说状态与影响面，凭据不出现值。"""
        lines = []
        for view in self.snapshot():
            if view["secret"]:
                detail = _secret_label(view["configured"])
            elif view["configured"]:
                detail = f"已配置（{view['value']}）"
            else:
                detail = "未配置"
            lines.append(f"- {view['label']}（{view['name']}）：{detail}")
        return "当前配置：\n" + "\n".join(lines[:limit])

    def form_ref(self, item):
        # Plain settings are versioned by audit identity, not by value: undo
        # or changing A → B → A still invalidates a card opened before B.
        if item.secret:
            return None
        with self.store.connect() as db:
            revision = db.execute(
                "SELECT COALESCE(MAX(id),0) FROM config_change WHERE item=?", (item.name,),
            ).fetchone()[0]
        return f"config-change:{revision}"

    def history(self, limit=20):
        with self.store.connect() as db:
            return [
                dict(row)
                for row in db.execute(
                    "SELECT * FROM config_change ORDER BY id DESC LIMIT ?", (limit,)
                )
            ]

    # ---- 写入 ----

    def _validate(self, item, value):
        if not isinstance(value, str):
            raise UserError("配置值必须是文本。")
        return item.validate(value) if item.validate else value.strip()

    def set(self, name, value, origin="用户"):
        item = self.item(name)
        normalized = self._validate(item, value)
        with self.lock, self.store.connect() as db:
            if item.secret:
                previous = self.vault.get(item.field)
                self.vault.put(item.field, normalized)
                changed = bool(previous) != bool(normalized)
                old, new = _secret_label(bool(previous)), _secret_label(bool(normalized))
                try:
                    if changed:
                        db.execute(
                            "INSERT INTO config_change(item,origin,old,new) VALUES (?,?,?,?)",
                            (item.name, origin, old, new),
                        )
                    db.commit()
                except Exception:
                    # 凭据与数据库不一致时回退凭据，避免写入看似成功。
                    self.vault.put(item.field, previous or "")
                    raise
            else:
                before = self._state(db, item)
                changed = self._set_plain(db, item, normalized, before["value"], origin)
        return {
            "item": item.name,
            "label": item.label,
            "changed": changed,
            "value": "" if item.secret else normalized,
            "configured": bool(normalized),
        }

    @staticmethod
    def _set_plain(db, item, value, previous, origin):
        save_setting(db, item.field, value)
        if value == previous:
            return False
        db.execute(
            "INSERT INTO config_change(item,origin,old,new) VALUES (?,?,?,?)",
            (item.name, origin, previous, value),
        )
        return True

    def clear(self, name, origin="用户"):
        return self.set(name, "", origin)

    def undo(self, change=None):
        with self.lock, self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if change is None:
                row = db.execute(
                    "SELECT * FROM config_change ORDER BY id DESC LIMIT 1"
                ).fetchone()
            else:
                row = db.execute(
                    "SELECT * FROM config_change WHERE id=?", (change,)
                ).fetchone()
            if row is None or row["origin"] == "撤销":
                raise UserError("没有可撤销的配置变更。")
            item = self.item(row["item"])
            if item.secret:
                raise UserError("凭据类配置无法撤销，请重新填写或清除。")
            # 用记录身份判定，不能用值相等代替，较新的变更可能恰好回到同一个值。
            latest = db.execute(
                "SELECT MAX(id) FROM config_change WHERE item=?", (item.name,),
            ).fetchone()[0]
            current = self._state(db, item)["value"]
            if latest != row["id"] or current != row["new"]:
                raise UserError("这项配置已变化，请重新查看最新变更。")
            previous = self._validate(item, row["old"])
            changed = self._set_plain(db, item, previous, current, "撤销")
            db.execute("DELETE FROM config_change WHERE id=?", (row["id"],))
            return {"item": item.name, "label": item.label, "changed": changed,
                    "value": previous, "configured": bool(previous), "undone": row["id"]}
