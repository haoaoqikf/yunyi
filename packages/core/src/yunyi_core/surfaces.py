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
from datetime import datetime, timezone
from threading import RLock, Timer
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .errors import UserError

PENDING = "待确认"
_UNSET = object()


class ExecutorOption(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    label: str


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
    executor_options: list[ExecutorOption] | None = None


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


class Run(BaseModel):
    """执行进度实例的展示字段：只放可核对的事实，不含模型自述的进度。"""

    model_config = ConfigDict(extra="forbid")

    state: str
    calls: int = 0
    step_count: int = 0
    step: str = ""
    workdir: str = ""


class TaskItem(BaseModel):
    """总览里的一行任务：名称、阶段与已完成调用数。"""

    model_config = ConfigDict(extra="forbid")

    label: str
    state: str
    calls: int = 0


class Tasks(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[TaskItem] = Field(default_factory=list)


class Table(BaseModel):
    """本地查询结果的表格；行列有界，超出部分截断并标注。"""

    model_config = ConfigDict(extra="forbid")

    title: str
    columns: list[str]
    rows: list[list[str]]
    truncated: bool = False


class ChartDay(BaseModel):
    model_config = ConfigDict(extra="forbid")

    date: str
    covered: bool
    count: int | None = None
    items: list[dict] = Field(default_factory=list)


class ChartCard(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str
    type: str = "bar"
    days: list[ChartDay] = Field(default_factory=list)


class FileCard(BaseModel):
    """文件卡只确认已保存的内容；交付卡可打开所在目录，不执行文件。"""

    model_config = ConfigDict(extra="forbid")

    name: str
    path: str
    size: int = 0
    state: str = "就绪"
    reveal: bool = False


class MemoryCandidate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: Literal["background", "preference", "goal", "habit"]
    rule: str = Field(min_length=1, max_length=500)
    scope: str | None
    reason: str = Field(max_length=200)


class DecisionPanel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str
    choices: list[str]
    workdir: str | None = None
    target: str | list[str] | None = None
    preview: str | None = None


class TrustCapability(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    version: int
    label: str
    description: str


class TrustPanel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["grant", "status", "revoke"]
    revision: int
    granted: dict[str, int]
    capabilities: list[TrustCapability]
    task: int | None = None
    directory: str | None = None
    standalone: bool | None = None


TRUST_ACTIONS = {
    "grant": ("grant_all", "cancel_task"),
    "status": (),
    "revoke": ("revoke_all", "cancel"),
}


MODELS = {
    "execution_trust": TrustPanel,
    "decision": DecisionPanel,
    "memory_candidate": MemoryCandidate,
    "approval": Approval,
    "config": ConfigForm,
    "run": Run,
    "tasks": Tasks,
    "table": Table,
    "chart": ChartCard,
    "file": FileCard,
}

# 每类实例当前允许的动作标识。界面按返回的列表渲染，不自行增删。
ACTION_IDS = {
    "decision": ("choose_0", "choose_1", "choose_2", "choose_3"),
    "execution_trust": ("grant_all", "cancel_task", "revoke_all", "cancel"),
    "approval": ("allow", "deny"), "config": ("submit", "cancel"),
    "memory_candidate": ("accept", "edit", "reject"),
    "run": ("stop",),
    "file": ("reveal",),
}
PRIMARY, QUIET = "primary", "quiet"


def supported_surface(row):
    """只投影当前协议的授权卡，不改写关联历史消息或旧实例。"""
    return row["kind"] != "execution_trust" or json.loads(row["payload"]).get("mode") in TRUST_ACTIONS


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
        if supported_surface(row)
    ]



class Surfaces:
    """实例的读写入口。写入统一在这里递增版本，读取统一在这里投影动作。

    写入后按实例合并推送：同一实例在 `window` 秒内的连续变化只送达一次最新值，
    界面因此不需要自己攒事件。传入 `db` 时沿用调用方的事务：审批登记要与
    `approval` 行同一次提交，另开连接会在 SQLite 的写锁上互相等待。
    """

    def __init__(self, store, publish=None, window=0.1):
        self.store = store
        self.publish = publish
        self.window = window
        # 核心按行并发处理请求，写入、队列与版本比较共用一把锁。
        self.lock = RLock()
        self._queue = {}
        self._timer = None
        # 绑定来源 -> 从权威记录重建展示数据的函数；由服务装配，核心不猜业务字段。
        self.builders = {}

    @contextmanager
    def _connection(self, db=None):
        with self.lock:
            if db is not None:
                yield db
            else:
                with self.store.connect() as conn:
                    yield conn

    # ---- 推送 ----

    def bind(self, source, builder):
        self.builders[source] = builder

    def touch(self, id):
        """把一次变化排进合并窗口；窗口结束后按实例送最新值。"""
        if self.publish is None:
            return
        with self.lock:
            self._queue[id] = True
            if self._timer is None:
                self._timer = Timer(self.window, self.flush)
                self._timer.daemon = True
                self._timer.start()

    def flush(self):
        """立即送达排队的变化。测试用它避免等待定时器。"""
        with self.lock:
            queue, self._queue, self._timer = self._queue, {}, None
        for id in queue:
            row = self.get(id)
            if row is not None:
                self.publish(row)

    def refresh_all(self, source):
        """刷新所有仍待处理的绑定实例；一次执行可能同时挂着多张卡片。"""
        with self.store.connect() as db:
            ids = [
                row[0]
                for row in db.execute(
                    "SELECT id FROM surface WHERE source=? AND state=?", (source, PENDING)
                )
            ]
        for id in ids:
            self.refresh(source, id)

    def ensure_bound(self, id, kind, origin, message, source, *, run=None):
        """第一次真正产生业务状态时才出现绑定实例，避免空卡片。"""
        if self.get(id) is None:
            self.open_bound(id, kind, origin, message, source, run=run)
        else:
            self.refresh(source, id)

    def refresh(self, source, id):
        """按绑定的业务状态重建实例展示数据；已结束的实例不再刷新。"""
        builder = self.builders.get(source)
        row = self.get(id)
        if builder is None or row is None or row["state"] != PENDING:
            return
        payload = builder(id)
        if payload is not None:
            self.update(id, payload=payload_of(row["kind"], payload))

    # ---- 写入 ----

    def open(
        self, id, kind, origin, message, payload, *, run=None, ref=None, source=None,
        container="inline", db=None, state=PENDING,
    ):
        """登记或重置一个实例。重复登记同一标识视为同一次交互的重新开始。"""
        data = payload_of(kind, payload)
        with self._connection(db) as conn:
            conn.execute(
                """INSERT INTO surface(id,kind,origin,message,run,ref,payload,state,source,
                                      container,revision)
                   VALUES (?,?,?,?,?,?,?,?,?,?,1)
                   ON CONFLICT(id) DO UPDATE SET
                     kind=excluded.kind,origin=excluded.origin,message=excluded.message,
                     run=excluded.run,ref=excluded.ref,payload=excluded.payload,
                     state=excluded.state,outcome=NULL,decided=NULL,
                     source=excluded.source,container=excluded.container,
                     created=CASE WHEN excluded.kind='execution_trust' AND surface.state<>'待确认'
                                  THEN CURRENT_TIMESTAMP ELSE surface.created END,
                     revision=surface.revision+1""",
                (
                    id,
                    kind,
                    origin,
                    message,
                    run,
                    ref,
                    json.dumps(data, ensure_ascii=False),
                    state,
                    source,
                    container,
                ),
            )
        self.touch(id)

    def open_bound(self, id, kind, origin, message, source, *, run=None, ref=None,
                   container="inline"):
        """登记一个绑定实例：首帧展示数据也由权威记录生成，调用方不提供数值。"""
        builder = self.builders.get(source)
        if builder is None:
            raise UserError("这个绑定的数据来源尚未登记。")
        payload = builder(id)
        if payload is None:
            raise UserError("绑定的数据还不可用。")
        self.open(
            id, kind, origin, message, payload, run=run, ref=ref, source=source,
            container=container,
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
        self.touch(id)

    def finish(self, id, state, outcome=None, db=None):
        self.update(id, state=state, outcome=outcome, decided=True, db=db)

    def finish_run(self, run, *, state=None, outcome=None):
        """把一次执行的终态写回它的实例：未决的结束，已允许的补上结果。"""
        touched = set()
        with self._connection() as db:
            if state:
                touched.update(
                    row[0]
                    for row in db.execute(
                        "SELECT id FROM surface WHERE run=? AND kind IN ('approval','decision') AND state=?",
                        (run, PENDING),
                    )
                )
                db.execute(
                    """UPDATE surface SET state=?,decided=COALESCE(decided,CURRENT_TIMESTAMP),
                              revision=revision+1
                       WHERE run=? AND kind IN ('approval','decision') AND state=?""",
                    (state, run, PENDING),
                )
            if outcome:
                # 只补充已允许那一项的结果；拒绝与取消保留各自的措辞。
                touched.update(
                    row[0]
                    for row in db.execute(
                        "SELECT id FROM surface WHERE run=? AND kind='approval' AND state='允许'",
                        (run,),
                    )
                )
                db.execute(
                    """UPDATE surface SET outcome=?,revision=revision+1
                       WHERE run=? AND kind='approval' AND state='允许'""",
                    (outcome, run),
                )
        for id in touched:
            self.touch(id)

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

    @staticmethod
    def trust_now():
        return datetime.now(timezone.utc)

    def due_trust(self):
        """仅选出应收口的授权面板，不影响其他审批。created 落盘，重启不延长。"""
        with self._connection() as db:
            return [dict(row) for row in db.execute(
                """SELECT id,run,payload,kind FROM surface WHERE kind='execution_trust' AND state=?
                   AND (json_extract(payload,'$.mode')='status'
                        OR created <= datetime(?,'-15 minutes'))""",
                (PENDING, self.trust_now().isoformat()),
            ) if supported_surface(row)]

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
        return dict(row) if row and supported_surface(row) else None

    def project(self, row, pending=()):
        state = row["state"]
        return {
            "id": row["id"],
            "kind": row["kind"],
            "origin": row["origin"],
            "message": row["message"],
            **({"run": row["run"]} if row["run"] is not None else {}),
            "container": row["container"],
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
        if row["kind"] == "run":
            state = json.loads(row["payload"]).get("state")
            if state not in ("执行中", "等待授权"):
                return []
        if row["kind"] == "approval":
            if row["ref"]:
                allowed = row["approval_state"] == PENDING and row["run_state"] == "等待授权"
            else:
                allowed = row["id"].removeprefix("permission:") in pending
            if not allowed:
                return []
        actions = ACTION_IDS.get(row["kind"], ())
        if row["kind"] == "decision":
            if row["origin"] != "high-impact" and (
                row["approval_state"] != PENDING or row["run_state"] != "等待授权"
            ):
                return []
            actions = actions[:len(json.loads(row["payload"])["choices"])]
        if row["kind"] == "file" and (
            row["origin"] != "file-delivery" or not json.loads(row["payload"]).get("reveal")
        ):
            return []
        if row["kind"] == "approval":
            options = json.loads(row["payload"]).get("executor_options")
            if options is not None:
                actions = tuple(f"executor_{index}" for index in range(len(options)))
        if row["kind"] == "execution_trust":
            payload = json.loads(row["payload"])
            actions = TRUST_ACTIONS[payload["mode"]]
            if payload["mode"] == "grant" and not (payload.get("task") or payload.get("standalone")) and row["run_state"] != "等待授权":
                return []
        return [
            {"id": action, "style": PRIMARY if index == 0 else QUIET}
            for index, action in enumerate(actions)
        ]
