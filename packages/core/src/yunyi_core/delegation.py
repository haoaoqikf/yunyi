import asyncio
import contextlib
import json
import logging
import os
from pathlib import Path
from threading import Event, Lock, Thread
from uuid import uuid4

from .errors import UserError
from .process_tree import spawn_executor
from .storage import message, save_setting, setting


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
        choices = {
            o.kind: o.option_id
            for o in options
            if o.kind in {"allow_once", "reject_once"}
        }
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
            allow="allow_once" in choices,
        )
        self.owner.open_surface(
            f"permission:{key}",
            mid,
            {
                "tool_name": tool_call.title or "工具操作",
                "target": target,
                "task": self.task["id"],
                "permission": key,
            },
        )
        try:
            selected = await future
            option = choices.get(selected)
            allowed = selected == "allow_once" and bool(option)
            if self.cancelled:
                text, state = "已取消本次执行", "已取消"
            else:
                text = "已允许本次操作" if allowed else "已拒绝本次操作"
                state = "允许" if allowed else "拒绝"
            self.record(text, resolved=key)
            self.owner.close_surface(f"permission:{key}", state, text)
            outcome = AllowedOutcome(optionId=option) if option else DeniedOutcome()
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
                stage = "设置权限模式"
                if session.modes and session.modes.current_mode_id != "default":
                    if not any(
                        mode.id == "default" for mode in session.modes.available_modes
                    ):
                        raise UserError("执行器缺少逐次授权的默认权限模式。")
                    await conn.set_session_mode(
                        session_id=self.session, mode_id="default"
                    )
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
                            state = (
                                "已取消"
                                if self.cancelled or result.stop_reason == "cancelled"
                                else "完成"
                            )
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
                future.set_result("reject_once")
        if self.connection and self.session:
            await self.connection.cancel(session_id=self.session)


class Delegations:
    def __init__(self, store, emit, spawn=spawn_executor):
        self.store, self.emit, self.spawn = store, emit, spawn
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
            db.execute(
                """UPDATE surface SET state='已中断',decided=COALESCE(decided,CURRENT_TIMESTAMP)
                   WHERE kind='approval' AND ref IS NULL AND state='待确认'"""
            )

    # ---- 交互实例 ----

    def open_surface(self, id, message_id, payload):
        with self.store.connect() as db:
            db.execute(
                """INSERT OR REPLACE INTO surface(id,kind,origin,message,payload,state)
                   VALUES (?,?,?,?,?,?)""",
                (
                    id,
                    "approval",
                    "client",
                    message_id,
                    json.dumps(payload, ensure_ascii=False),
                    "待确认",
                ),
            )

    def close_surface(self, id, state, outcome=""):
        with self.store.connect() as db:
            db.execute(
                "UPDATE surface SET state=?,outcome=?,decided=CURRENT_TIMESTAMP WHERE id=?",
                (state, outcome or None, id),
            )

    def pending_keys(self):
        """当前进程内仍可决定的委托授权标识。"""
        keys = set()
        with self.pending_lock:
            for turn in list(self.running.values()):
                keys.update(turn.pending)
        return keys

    def configure(self, path):
        exe = Path(path)
        if (
            not exe.is_absolute()
            or not exe.is_file()
            or exe.suffix.casefold() != ".exe"
        ):
            raise UserError("请选择已安装的独立 ACP 适配器可执行文件。")
        with self.store.connect() as db:
            save_setting(db, "adapter", str(exe))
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
        self.emit("timeline", {})
        return {"id": id}

    def confirm(self, id, directory):
        path = Path(directory)
        if not path.is_absolute() or not path.is_dir():
            raise UserError("请确认有效的本地工作目录。")
        with self.store.connect() as db:
            exe = setting(db, "adapter")
            if not exe:
                raise UserError("请先在设置中选择 ACP 适配器。")
            if not db.execute(
                """UPDATE delegation SET state='执行中', directory=?
                              WHERE id=? AND state IN ('等待确认','中断','已取消')""",
                (str(path.resolve()), id),
            ).rowcount:
                raise UserError("该委托当前无法启动。")
            row = dict(
                db.execute("SELECT * FROM delegation WHERE id=?", (id,)).fetchone()
            )
        turn = Turn(self, row)

        async def start():
            self.running[id] = turn
            await turn.run(exe)

        asyncio.run_coroutine_threadsafe(start(), self.loop)
        self.emit("timeline", {})
        return {}

    def decide(self, id, permission=None, allow=False):
        async def act():
            turn = self.running.get(id)
            if not turn:
                raise UserError("执行已结束。")
            if permission is None:
                await turn.cancel()
            else:
                pair = turn.pending.get(permission)
                if not pair or pair[0].done():
                    raise UserError("授权请求已处理。")
                pair[0].set_result("allow_once" if allow is True else "reject_once")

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
