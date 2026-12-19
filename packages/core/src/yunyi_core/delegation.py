import asyncio
import contextlib
import json
import logging
from pathlib import Path
from threading import Event, Lock, Thread
from uuid import uuid4

from .acp_catalog import AdapterCatalog, CATALOG, clean_env
from .config import Config
from .errors import UserError
from .process_tree import spawn_executor
from .storage import message, save_setting, setting
from .surfaces import Surfaces


def default_executor(db):
    selected = setting(db, "acp_default_executor")
    if selected is None:
        return "claude" if setting(db, "adapter") else ""
    return selected


class SetupCancelled(Exception):
    """The user cancelled before a task prompt was submitted."""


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
        executor = self.task.get("executor")
        if executor:
            self.owner.connection_state[executor] = {
                "unauthenticated": "login_required", "authenticated": "authenticated", "not_required": "authenticated",
            }.get(state, "connected")
        if state == "unauthenticated" and self.task.get("id"):
            self.record(f"{CATALOG[executor][0]} 需要登录，请在任务卡上处理登录后重试。")

    async def request_permission(self, session_id, tool_call, options, **kwargs):
        from acp.schema import AllowedOutcome, DeniedOutcome, RequestPermissionResponse

        if self.cancelled or session_id != self.session:
            return RequestPermissionResponse(outcome=DeniedOutcome())
        choices = {o.option_id: o for o in options}
        if (not options or len(choices) != len(options)
                or any(not o.option_id.strip() or not o.name.strip() for o in options)):
            self.record("执行器未提供可辨认的审批选项，本次工具操作已取消。")
            return RequestPermissionResponse(outcome=DeniedOutcome())
        key = str(uuid4())
        future = asyncio.get_running_loop().create_future()
        with self.owner.pending_lock:
            self.pending[key] = (future, choices)
        target = [loc.path for loc in tool_call.locations or [] if loc.path.strip()]
        if not target and tool_call.raw_input:
            target = [json.dumps(tool_call.raw_input, ensure_ascii=False)[:2000]]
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
                "executor": self.task["executor"],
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
        except asyncio.CancelledError:
            self.owner.close_surface(
                f"permission:{key}", "已取消" if self.cancelled else "已中断",
                "任务已取消" if self.cancelled else "执行器已退出，权限请求未执行",
            )
            raise
        finally:
            with self.owner.pending_lock:
                self.pending.pop(key, None)

    async def during_setup(self, operation):
        work = asyncio.ensure_future(operation)
        stop = asyncio.create_task(self.cancel_requested.wait())
        try:
            await asyncio.wait([work, stop], return_when=asyncio.FIRST_COMPLETED)
            if self.cancelled:
                raise SetupCancelled
            return work.result()
        finally:
            for task in (work, stop):
                if not task.done():
                    task.cancel()
            await asyncio.gather(work, stop, return_exceptions=True)

    async def run(self, launch):
        executor = self.task["executor"]
        executable, args = launch
        state = "中断"
        stage = "启动"
        try:
            from acp.schema import TextContentBlock

            async with self.owner.spawn(
                self,
                executable,
                *args,
                cwd=self.task["directory"],
                env=clean_env(executor),
                transport_kwargs={"stderr": asyncio.subprocess.DEVNULL},
            ) as (conn, process):
                self.connection = conn
                stage = "握手"
                hello = await self.during_setup(self.owner.initialize(conn))
                auth = await self.during_setup(self.owner.auth_state(conn, hello))
                self.owner.connection_state[executor] = auth
                if auth == "login_required":
                    from acp.exceptions import RequestError
                    raise RequestError.auth_required()
                stage = "创建会话"
                session = await self.during_setup(asyncio.wait_for(
                    conn.new_session(cwd=self.task["directory"], mcp_servers=[]), 60
                ))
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
        except SetupCancelled:
            state = "已取消"
        except Exception as exc:
            logging.getLogger(__name__).warning(
                "ACP %s失败 (%s, code=%s)",
                stage,
                type(exc).__name__,
                getattr(exc, "winerror", getattr(exc, "code", None)),
            )
            if getattr(exc, "code", None) == -32000 and "auth" in str(exc).casefold():
                self.owner.connection_state[executor] = "login_required"
                self.record(f"{CATALOG[executor][0]} 需要登录。请登录后明确重试，云仪没有切换执行器。")
            else:
                self.record(f"{CATALOG[executor][0]} {stage}失败。请在任务卡上检查连接。")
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
        self.catalog = AdapterCatalog(store.path.parent)
        self.connection_state = {}
        self.setup_lock = Lock()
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

    @staticmethod
    def check_executor(executor, empty=False):
        if not isinstance(executor, str) or (executor not in CATALOG and not (empty and executor == "")):
            raise UserError("请选择 Claude Code 或 Codex。")
        return executor

    def choose_default(self, executor):
        self.check_executor(executor, empty=True)
        with self.store.connect() as db:
            save_setting(db, "acp_default_executor", executor)
        return self.status()

    def _settings(self):
        with self.store.connect() as db:
            return default_executor(db), setting(db, "adapter")

    def status(self):
        default, manual = self._settings()
        return {"default": default, "agents": [
            {"id": agent, "label": CATALOG[agent][0],
             "state": self.connection_state.get(agent, "available") if self.catalog.resolve(agent, manual) else "missing",
             "version": CATALOG[agent][3]}
            for agent in CATALOG]}

    @staticmethod
    async def initialize(conn):
        hello = await asyncio.wait_for(conn.initialize(protocol_version=1), 20)
        if hello.protocol_version != 1:
            raise UserError("适配器不支持 ACP v1。")
        return hello

    @staticmethod
    async def auth_state(conn, hello):
        from acp.exceptions import RequestError

        auth = getattr(hello.agent_capabilities, "auth", None)
        if getattr(auth, "status", None) is not None:
            try:
                status = (await asyncio.wait_for(conn.auth_status(), 8)).state
            except RequestError as exc:
                if exc.code != -32601:
                    raise
            else:
                if status in ("authenticated", "not_required"):
                    return "authenticated"
                if status == "unauthenticated":
                    return "login_required"
        return "connected"

    def install(self, executor):
        self.check_executor(executor)
        self.catalog.install(executor, self._settings()[1])
        return self.probe(executor)

    def probe(self, executor, login=False):
        self.check_executor(executor)
        if type(login) is not bool:
            raise UserError("连接操作无效。")
        launch = self.catalog.resolve(executor, self._settings()[1])
        if not launch:
            raise UserError(f"请先安装 {CATALOG[executor][0]} 适配器。")
        if not self.setup_lock.acquire(blocking=False):
            raise UserError("正在检查连接或等待登录。")
        from acp.exceptions import RequestError
        from acp.schema import AuthMethodAgent

        async def connect():
            exe, args = launch
            # A check is not a project session. It sends no files, prompt or directory.
            probe = Turn(self, {"executor":executor})
            async with self.spawn(probe, exe, *args, cwd=str(self.store.path.parent),
                                  env=clean_env(executor), transport_kwargs={"stderr":asyncio.subprocess.DEVNULL}) as (conn, _):
                hello = await self.initialize(conn)
                if login:
                    safe_id = "chat-gpt" if executor == "codex" else "claude-login"
                    method = next((m for m in hello.auth_methods or ()
                                   if isinstance(m, AuthMethodAgent) and m.id == safe_id), None)
                    if not method:
                        raise UserError(f"请先在 {CATALOG[executor][0]} 自带的登录界面完成登录，然后返回检查连接。")
                    await asyncio.wait_for(conn.authenticate(method_id=safe_id), 100)
                state = await self.auth_state(conn, hello)
                return "authenticated" if login and state == "connected" else state

        future = None
        try:
            future = asyncio.run_coroutine_threadsafe(connect(), self.loop)
            self.connection_state[executor] = future.result(timeout=135 if login else 45)
        except RequestError as exc:
            if exc.code == -32000 and "auth" in str(exc).casefold():
                self.connection_state[executor] = "login_required"
            else:
                raise UserError(f"{CATALOG[executor][0]} 连接或登录没有完成。请检查该执行器后重试。") from exc
        except (TimeoutError, OSError, RuntimeError) as exc:
            if future is not None:
                future.cancel()
            raise UserError(f"{CATALOG[executor][0]} 没有完成连接或登录。请稍后重试。") from exc
        finally:
            self.setup_lock.release()
        return self.status()

    def prepare(self, goal, directory="", item=None, executor="", *, source_text=None):
        if not goal.strip():
            raise UserError("请输入委托的任务目标。")
        self.check_executor(executor, empty=True)
        with self.store.connect() as db:
            selected = executor or default_executor(db)
            id = db.execute(
                "INSERT INTO delegation(goal,directory,state,item,executor) VALUES (?,?,?,?,?)",
                (goal, directory, "等待确认", item, selected),
            ).lastrowid
            question = message(db, "用户", source_text or goal, item, detail={"task": id})
            reply = (message(db, "云仪", "请确认执行器和工作目录，再启动委托。", item, reply_to=question, detail={"task":id})
                     if source_text else None)
        self.surfaces.refresh_all("tasks")
        self.emit("timeline", {})
        return {"id":question, "reply_id":reply} if reply is not None else {"id":id}

    def check_directory(self, directory, id=None, executor=None):
        path = Path(directory)
        if not path.is_absolute() or not path.is_dir():
            raise UserError("请确认有效的本地工作目录。")
        with self.store.connect() as db:
            manual = setting(db, "adapter")
            row = db.execute("SELECT executor,state FROM delegation WHERE id=?", (id,)).fetchone() if id else None
            if id is not None and (row is None or row["state"] not in ("等待确认", "中断", "已取消")):
                raise UserError("该委托当前无法启动。")
            selected = executor if executor is not None else (row["executor"] if row else default_executor(db))
        selected = self.check_executor(selected)
        launch = self.catalog.resolve(selected, manual)
        if not launch:
            raise UserError(f"还没安装 {CATALOG[selected][0]} 适配器。请在任务卡上安装，或本次明确改用另一个执行器。")
        return str(path.resolve()), launch, selected

    def confirm(self, id, directory, executor=None):
        path, launch, selected = self.check_directory(directory, id, executor)
        stopped = Event()

        def dispatch(operation):
            revision = self.trust.snapshot()["revision"] if self.trust else None
            return self._dispatch(id, path, launch, selected, operation, revision, stopped)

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

    def _dispatch(self, id, path, launch, selected, operation, revision, stopped):
        # Publish a cancellable turn before the asynchronous executor handoff.
        # Cancellation sees the durable running transition and the Turn together.
        with self.pending_lock:
            with self.store.connect() as db:
                if not db.execute(
                    """UPDATE delegation SET state='执行中', directory=?, executor=?, session=NULL
                                  WHERE id=? AND state IN ('等待确认','中断','已取消')""",
                    (path, selected, id),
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
                    await turn.run(launch)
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
