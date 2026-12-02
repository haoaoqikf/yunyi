"""交互实例的记录层：登记、写入、版本与读取投影。

实例不是执行权威：审批仍由 `approval` 行与决定时的校验判定，配置仍由 `config.set` 判定。
这里只保存「挂在某条消息上的交互」的可展示内容、阶段与版本，供界面渲染与回看。

两类信息各只有一个来源：

- 展示字段由本模块的类型模型封闭校验，新增类型要同时登记模型与视图。
- 动作列表在读取时按权威状态投影，不落库，避免出现第二份「能不能点」。

动作只给标识与视觉语气，文案由对应视图提供，核心不持有界面措辞。
"""

import json
from contextlib import contextmanager
from threading import RLock

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .errors import UserError

PENDING = "待确认"
_UNSET = object()


class Approval(BaseModel):
    """审批实例的展示字段：工具、目标与它所属的执行或委托。"""

    model_config = ConfigDict(extra="forbid")

    tool_name: str
    target: str | list[str] | None = None
    args: dict | None = None
    run: int | None = None
    tool_call_id: str | None = None
    task: int | None = None
    permission: str | None = None


class ConfigForm(BaseModel):
    """配置实例的展示字段：只说需要填什么，不含提交值。"""

    model_config = ConfigDict(extra="forbid")

    item: str
    label: str
    action: str = "configure"
    form_type: str = "text"
    fields: list[str] = Field(default_factory=list)
    options: list[str] = Field(default_factory=list)
    hint: str = ""
    filled: bool = False
    note: str = ""


MODELS = {"approval": Approval, "config": ConfigForm}

# 每类实例当前允许的动作标识。界面按返回的列表渲染，不自行增删。
ACTION_IDS = {"approval": ("allow", "deny"), "config": ("submit", "cancel")}
PRIMARY, QUIET = "primary", "quiet"


def payload_of(kind, value):
    """按类型校验并规范化展示字段；未登记的类型直接拒绝，不产生实例。"""
    model = MODELS.get(kind)
    if model is None:
        raise UserError("这个交互类型尚未登记。")
    try:
        return model.model_validate(value).model_dump()
    except ValidationError as exc:
        raise UserError("交互内容不符合该类型的要求。") from exc


def page(db, messages):
    """当前一页消息上的实例。长对话里实例会持续累积，不能每次全量返回。"""
    ids = [row["id"] for row in messages]
    if not ids:
        return []
    marks = ",".join("?" for _ in ids)
    return [
        dict(row)
        for row in db.execute(
            f"""SELECT s.*,a.state AS approval_state,r.state AS run_state
                FROM surface s
                LEFT JOIN approval a ON a.id=s.ref
                LEFT JOIN agent_run r ON r.id=s.run
                WHERE s.message IS NULL OR s.message IN ({marks})
                ORDER BY s.message,s.id""",
            ids,
        )
    ]


class Surfaces:
    """实例的读写入口。写入统一在这里递增版本，读取统一在这里投影动作。

    传入 `db` 时沿用调用方的事务：审批登记要与 `approval` 行同一次提交，
    另开连接会在 SQLite 的写锁上互相等待。
    """

    def __init__(self, store):
        self.store = store
        # 核心按行并发处理请求，同一实例的写入与版本比较共用一把锁。
        self.lock = RLock()

    @contextmanager
    def _connection(self, db=None):
        with self.lock:
            if db is not None:
                yield db
            else:
                with self.store.connect() as conn:
                    yield conn

    # ---- 写入 ----

    def open(self, id, kind, origin, message, payload, *, run=None, ref=None, db=None):
        """登记或重置一个实例。重复登记同一标识视为同一次交互的重新开始。"""
        data = payload_of(kind, payload)
        with self._connection(db) as conn:
            conn.execute(
                """INSERT INTO surface(id,kind,origin,message,run,ref,payload,state,revision)
                   VALUES (?,?,?,?,?,?,?,?,1)
                   ON CONFLICT(id) DO UPDATE SET
                     kind=excluded.kind,origin=excluded.origin,message=excluded.message,
                     run=excluded.run,ref=excluded.ref,payload=excluded.payload,
                     state=excluded.state,outcome=NULL,decided=NULL,
                     revision=surface.revision+1""",
                (
                    id,
                    kind,
                    origin,
                    message,
                    run,
                    ref,
                    json.dumps(data, ensure_ascii=False),
                    PENDING,
                ),
            )

    def update(self, id, *, state=None, outcome=_UNSET, payload=None, decided=False, db=None):
        sets, args = [], []
        if state is not None:
            sets.append("state=?")
            args.append(state)
        if outcome is not _UNSET:
            sets.append("outcome=?")
            args.append(outcome)
        if payload is not None:
            sets.append("payload=?")
            args.append(json.dumps(payload, ensure_ascii=False))
        if not sets:
            return
        if decided:
            sets.append("decided=COALESCE(decided,CURRENT_TIMESTAMP)")
        sets.append("revision=revision+1")
        with self._connection(db) as conn:
            conn.execute(f"UPDATE surface SET {','.join(sets)} WHERE id=?", (*args, id))

    def finish(self, id, state, outcome=None, db=None):
        self.update(id, state=state, outcome=outcome, decided=True, db=db)

    def finish_run(self, run, *, state=None, outcome=None):
        """把一次执行的终态写回它的实例：未决的结束，已允许的补上结果。"""
        with self._connection() as db:
            if state:
                db.execute(
                    """UPDATE surface SET state=?,decided=COALESCE(decided,CURRENT_TIMESTAMP),
                              revision=revision+1
                       WHERE run=? AND kind='approval' AND state=?""",
                    (state, run, PENDING),
                )
            if outcome:
                # 只补充已允许那一项的结果；拒绝与取消保留各自的措辞。
                db.execute(
                    """UPDATE surface SET outcome=?,revision=revision+1
                       WHERE run=? AND kind='approval' AND state='允许'""",
                    (outcome, run),
                )

    def interrupt_delegations(self):
        """委托的待决授权只在进程内存里，重启后一律标记为已中断。"""
        with self._connection() as db:
            db.execute(
                """UPDATE surface SET state='已中断',decided=COALESCE(decided,CURRENT_TIMESTAMP),
                          revision=revision+1
                   WHERE kind='approval' AND ref IS NULL AND state=?""",
                (PENDING,),
            )

    def expire_configs(self, minutes=60):
        """长时间未填写的配置实例失效，避免旧意图被事后套用。"""
        with self._connection() as db:
            db.execute(
                """UPDATE surface SET state='已过期',decided=COALESCE(decided,CURRENT_TIMESTAMP),
                          revision=revision+1
                   WHERE kind='config' AND state=? AND created < datetime('now',?)""",
                (PENDING, f"-{int(minutes)} minutes"),
            )

    # ---- 读取 ----

    def get(self, id):
        with self.store.connect() as db:
            row = db.execute(
                """SELECT s.*,a.state AS approval_state,r.state AS run_state
                   FROM surface s
                   LEFT JOIN approval a ON a.id=s.ref
                   LEFT JOIN agent_run r ON r.id=s.run
                   WHERE s.id=?""",
                (id,),
            ).fetchone()
        return dict(row) if row else None

    def project(self, row, pending=()):
        state = row["state"]
        return {
            "id": row["id"],
            "kind": row["kind"],
            "origin": row["origin"],
            "message": row["message"],
            "payload": json.loads(row["payload"] or "{}"),
            "state": state,
            "outcome": row["outcome"],
            "phase": "pending" if state == PENDING else "settled",
            "revision": row["revision"],
            "created": row["created"],
            "decided": row["decided"],
            "actions": self.actions(row, pending),
        }

    def actions(self, row, pending=()):
        """能否操作只取决于权威状态；界面只渲染这里返回的列表。"""
        if row["state"] != PENDING:
            return []
        if row["kind"] == "approval":
            if row["ref"]:
                allowed = row["approval_state"] == PENDING and row["run_state"] == "等待授权"
            else:
                allowed = row["id"].removeprefix("permission:") in pending
            if not allowed:
                return []
        return [
            {"id": action, "style": PRIMARY if index == 0 else QUIET}
            for index, action in enumerate(ACTION_IDS.get(row["kind"], ()))
        ]
