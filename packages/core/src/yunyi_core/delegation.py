import asyncio
import contextlib
import json
import logging
import os
from pathlib import Path
from threading import Event, Lock, Thread
from uuid import uuid4

from .config import Config
from .errors import UserError
from .process_tree import spawn_executor
from .storage import message, setting
from .surfaces import Surfaces


class Turn:
    def __init__(self, owner, task):
        self.owner, self.task = owner, task
        self.connection = None
        self.session = None
        self.pending = {}
        self.chunk_message = None
        self.cancelled = False
        self.cancel_requested = asyncio.Event()

    def record(self, text, *, chunk=False, **detail):
        with self.owner.store.connect() as db:
            if chunk and self.chunk_message is not None:
                db.execute(
                    "UPDATE message SET body=body||? WHERE id=?",
                    (text, self.chunk_message),
                )
                mid = self.chunk_message
            else:
                mid = message(
                    db,
                    "委托",
                    text,
                    self.task["item"],
                    detail={"task": self.task["id"], **detail},
                )
                self.chunk_message = mid if chunk else None
        self.owner.emit("timeline", {})
        return mid

    async def session_update(self, session_id, update, **kwargs):
        if session_id != self.session:
            return
        data = update.model_dump(by_alias=True, exclude_none=True)
        kind = data.get("sessionUpdate")
        if kind == "agent_message_chunk":
            text = data.get("content", {}).get("text")
        elif kind in {"tool_call", "tool_call_update"}:
            text = data.get("title") or data.get("status")
        else:
            return
        if text:
            self.record(text, chunk=kind == "agent_message_chunk")

    async def auth_status_update(self, state, accounts=None, **kwargs):
        if state == "unauthenticated":
            self.record("Claude Code 尚未认证，请检查执行配置。")

    async def request_permission(self, session_id, tool_call, options, **kwargs):
        from acp.schema import AllowedOutcome, DeniedOutcome, RequestPermissionResponse

        if self.cancelled or session_id != self.session:
            return RequestPermissionResponse(outcome=DeniedOutcome())
        key = str(uuid4())
        choices = {o.option_id: o for o in options}
        future = asyncio.get_running_loop().create_future()
        with self.owner.pending_lock:
            self.pending[key] = (future, choices)
        target = [loc.path for loc in tool_call.locations or []]
        target = target or [json.dumps(tool_call.raw_input, ensure_ascii=False)[:2000]]
        mid = self.record(
            tool_call.title or "工具操作",
            permission=key,
            tool_call=tool_call.tool_call_id,
            tool_kind=tool_call.kind,
            target=target,
            allow=any(o.kind == "allow_once" for o in options),
        )
        self.owner.open_surface(
            f"permission:{key}",
            mid,
            {
                "tool_name": tool_call.title or "工具操作",
                "target": target,
                "task": self.task["id"],
                "permission": key,
                "executor_options": [
                    {"id": option.option_id, "label": option.name}
                    for option in options
                ],
            },
        )
        try:
            selected = await future
            option = choices.get(selected) if not self.cancelled else None
            allowed = option is not None and option.kind.startswith("allow_")
            if self.cancelled:
                # 取消要覆盖已经写下的决定，最终状态以取消为准。
                text = "已取消本次执行"
                self.owner.close_surface(f"permission:{key}", "已取消", text)
            else:
                text = option.name if option else "权限请求已取消"
                self.owner.close_surface(
                    f"permission:{key}", "允许" if allowed else "拒绝", text
                )
            self.record(text, resolved=key)
            outcome = AllowedOutcome(optionId=option.option_id) if option else DeniedOutcome()
            return RequestPermissionResponse(outcome=outcome)
        finally:
            with self.owner.pending_lock:
                self.pending.pop(key, None)

    async def run(self, executable):
        state = "中断"
        stage = "启动"
        try:
            from acp.schema import TextContentBlock

            env = {
                k: os.environ[k]
                for k in (
                    "CLAUDE_CONFIG_DIR",
                    "CLAUDE_CODE_OAUTH_TOKEN",
                    "HTTP_PROXY",
                    "HTTPS_PROXY",
                    "ALL_PROXY",
                    "NO_PROXY",
                )
                if k in os.environ
            }
            async with self.owner.spawn(
                self,
                executable,
                cwd=self.task["directory"],
                env=env,
                transport_kwargs={"stderr": asyncio.subprocess.DEVNULL},
            ) as (conn, process):
                self.connection = conn
                stage = "握手"
                hello = await asyncio.wait_for(conn.initialize(protocol_version=1), 30)
                if hello.protocol_version != 1:
                    raise UserError("适配器不支持 ACP v1。")
                stage = "创建会话"
                session = await asyncio.wait_for(
                    conn.new_session(cwd=self.task["directory"], mcp_servers=[]), 60
                )
                self.session = session.session_id
                with self.owner.store.connect() as db:
                    db.execute(
                        "UPDATE delegation SET session=? WHERE id=?",
                        (self.session, self.task["id"]),
                    )
                if self.cancelled:
                    state = "已取消"
                else:
                    stage = "执行"
                    call = asyncio.create_task(
                        conn.prompt(
                            session_id=self.session,
                            prompt=[TextContentBlock(text=self.task["goal"])],
                        )
                    )
                    ended = asyncio.create_task(process.wait())
                    deadline = asyncio.create_task(self._cancel_deadline())
                    try:
                        done, _ = await asyncio.wait(
                            [call, ended, deadline], return_when=asyncio.FIRST_COMPLETED
                        )
                        if call in done:
                            result = call.result()
                            reason = result.stop_reason
                            if self.cancelled or reason == "cancelled":
                                state = "已取消"
                            elif reason == "end_turn":
                                state = "完成"
                            else:
                                self.record({
                                    "max_tokens": "执行器达到输出上限，委托未完成。",
                                    "max_turn_requests": "执行器达到步骤请求上限，委托未完成。",
                                    "refusal": "执行器拒绝继续，委托未完成。",
                                }.get(reason, "执行器未确认完成，请查看已有进度。"))
                        elif deadline in done:
                            state = "已取消"
                    finally:
                        for task in (call, ended, deadline):
                            if not task.done():
                                task.cancel()
                        await asyncio.gather(
                            call, ended, deadline, return_exceptions=True
                        )
        except Exception as exc:
            logging.getLogger(__name__).warning(
                "ACP %s失败 (%s, code=%s)",
                stage,
                type(exc).__name__,
                getattr(exc, "winerror", getattr(exc, "code", None)),
            )
            self.record(f"执行器{stage}失败，请检查独立适配器与 Claude Code 配置。")
        finally:
            self.owner.running.pop(self.task["id"], None)
            with self.owner.store.connect() as db:
                db.execute(
                    "UPDATE delegation SET state=? WHERE id=?", (state, self.task["id"])
                )
            self.record(state)
            self.owner.surfaces.refresh_all("tasks")

    async def _cancel_deadline(self):
        await self.cancel_requested.wait()
        # 优先等待执行器回传终态；无响应时退出上下文并关闭整个任务进程树。
        await asyncio.sleep(5)

    async def cancel(self):
        self.cancelled = True
        self.cancel_requested.set()
        with self.owner.pending_lock:
            waiting = list(self.pending.values())
        for future, _ in waiting:
            if not future.done():
                future.set_result(None)
        if self.connection and self.session:
            await self.connection.cancel(session_id=self.session)


class Delegations:
    def __init__(self, store, emit, spawn=spawn_executor, config=None, surfaces=None, trust=None):
        self.store, self.emit, self.spawn = store, emit, spawn
        self.trust = trust
        # 适配器路径不是凭据，缺省配置不接触系统凭据存储。
        self.config = config or Config(store, None)
        self.surfaces = surfaces or Surfaces(store)
        self.running = {}
        # 待决授权由 asyncio 线程写入，时间线在核心线程读取，读写都要经过这把锁。
        self.pending_lock = Lock()
        self.loop = asyncio.new_event_loop()
        ready = Event()

        def worker():
            asyncio.set_event_loop(self.loop)
            self.loop.call_soon(ready.set)
            self.loop.run_forever()

        self.thread = Thread(target=worker, daemon=True)
        self.thread.start()
        ready.wait()
        with store.connect() as db:
            for row in db.execute(
                "SELECT id,item FROM delegation WHERE state='执行中'"
            ).fetchall():
                message(
                    db,
                    "委托",
                    "上次执行已中断",
                    row["item"],
                    detail={"task": row["id"]},
                )
            db.execute("UPDATE delegation SET state='中断' WHERE state='执行中'")
        # 委托的待决授权只在进程内存里，重启后无法继续，实例一律标记为已中断。
        self.surfaces.interrupt_delegations()

    # ---- 交互实例 ----

    def open_surface(self, id, message_id, payload):
        self.surfaces.open(id, "approval", "client", message_id, payload)

    def close_surface(self, id, state, outcome=""):
        self.surfaces.finish(id, state, outcome or None)

    def pending_keys(self):
        """当前进程内仍可决定的委托授权标识。"""
        keys = set()
        with self.pending_lock:
            for turn in list(self.running.values()):
                keys.update(turn.pending)
        return keys

    def configure(self, path):
        self.config.set("acp_adapter", path or "")
        return {}

    def prepare(self, goal, directory="", item=None):
        if not goal.strip():
            raise UserError("请输入委托的任务目标。")
        with self.store.connect() as db:
            id = db.execute(
                "INSERT INTO delegation(goal,directory,state,item) VALUES (?,?,?,?)",
                (goal, directory, "等待确认", item),
            ).lastrowid
            message(db, "用户", goal, item, detail={"task": id})
        self.surfaces.refresh_all("tasks")
        self.emit("timeline", {})
        return {"id": id}

    def check_directory(self, directory):
        path = Path(directory)
        if not path.is_absolute() or not path.is_dir():
            raise UserError("请确认有效的本地工作目录。")
        with self.store.connect() as db:
            exe = setting(db, "adapter")
        if not exe:
            raise UserError("还没有配置 ACP 适配器路径。告诉我可执行文件位置，我在对话里配置。")
        return str(path.resolve()), exe

    def confirm(self, id, directory):
        path, exe = self.check_directory(directory)
        stopped = Event()

        def dispatch(operation):
            revision = self.trust.snapshot()["revision"] if self.trust else None
            return self._dispatch(id, path, exe, operation, revision, stopped)

        def cancel():
            stopped.set()
            asyncio.run_coroutine_threadsafe(self._cancel(id), self.loop)

        if self.trust:
            self.trust.start("delegation", dispatch, cancel, task=id)
        else:
            dispatch(None)
        self.surfaces.refresh_all("tasks")
        self.emit("timeline", {})
        return {}

    def _dispatch(self, id, path, exe, operation, revision, stopped):
        # Publish a cancellable turn before the asynchronous executor handoff.
        # Cancellation sees the durable running transition and the Turn together.
        with self.pending_lock:
            with self.store.connect() as db:
                if not db.execute(
                    """UPDATE delegation SET state='执行中', directory=?
                                  WHERE id=? AND state IN ('等待确认','中断','已取消')""",
                    (path, id),
                ).rowcount:
                    raise UserError("该委托当前无法启动。")
                row = dict(
                    db.execute("SELECT * FROM delegation WHERE id=?", (id,)).fetchone()
                )
            turn = Turn(self, row)
            self.running[id] = turn

        async def start():
            result = "待核实"
            try:
                if stopped.is_set() or (
                    self.trust and not self.trust.still_permits("delegation", revision)
                ):
                    turn.cancelled = True
                if turn.cancelled:
                    self.running.pop(id, None)
                    with self.store.connect() as db:
                        db.execute("UPDATE delegation SET state='已取消' WHERE id=?", (id,))
                    turn.record("已取消")
                else:
                    await turn.run(exe)
                with self.store.connect() as db:
                    result = db.execute("SELECT state FROM delegation WHERE id=?", (id,)).fetchone()[0]
            finally:
                if operation is not None:
                    self.trust.finish(operation, result)

        asyncio.run_coroutine_threadsafe(start(), self.loop)

    async def _cancel(self, id):
        if turn := self.running.get(id):
            await turn.cancel()

    def decide(self, id, permission=None, allow=False, *, option=None):
        async def act():
            with self.pending_lock:
                turn = self.running.get(id)
            if not turn:
                raise UserError("执行已结束。")
            if permission is None:
                await turn.cancel()
            else:
                pair = turn.pending.get(permission)
                if not pair or pair[0].done():
                    raise UserError("授权请求已处理。")
                selected = option
                if selected is None:
                    kind = "allow_once" if allow is True else "reject_once"
                    selected = next((key for key, item in pair[1].items() if item.kind == kind), None)
                elif selected not in pair[1]:
                    raise UserError("执行器没有提供这个选项。")
                pair[0].set_result(selected)

        asyncio.run_coroutine_threadsafe(act(), self.loop).result(timeout=10)
        return {}

    def close(self):
        async def stop():
            tasks = [
                task
                for task in asyncio.all_tasks()
                if task is not asyncio.current_task()
            ]
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

        with contextlib.suppress(TimeoutError):
            asyncio.run_coroutine_threadsafe(stop(), self.loop).result(timeout=8)
        self.loop.call_soon_threadsafe(self.loop.stop)
        self.thread.join(timeout=2)
        if not self.thread.is_alive():
            self.loop.close()
