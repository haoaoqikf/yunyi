"""Authenticated loopback gateway for the existing, authoritative Service."""
import asyncio
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
import hashlib
import hmac
import json
import logging
import os
import socket
from threading import Lock

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from pydantic import ValidationError
import uvicorn

from .errors import UserError
from .local_roles import HOST, exclusive_role, runtime_directory, write_descriptor
from .protocol import envelope, validator
from .role_broker import WorkerBroker, LEASE_SECONDS
from .service import Service

# Read-only projections need no durable dedup record. All other invocations
# have at-most-once registration, including if the caller disconnects.
READS = frozenset({"status", "timeline", "history.search", "history.inspect", "history.question_body",
    "history.answer_body", "runs.overview", "runs.inspect", "resource.get", "settings",
    "background.get", "config.list", "config.history", "workbench.get", "structured.get",
    "structured.compare", "chat.submission_status", "acp.status", "resource.preview_table"})
CONTROL = frozenset({"chat.stop", "agent.cancel", "trust.emergency_stop", "background.stop_run", "task.cancel"})
MAX_PACKET = 100 * 1024 * 1024


class Events:
    """Bounded replay of live events. Durable business snapshots remain in Service."""
    def __init__(self):
        self.lock = Lock()
        self.sequence = 0
        self.history = deque(maxlen=256)

    def emit(self, name, data):
        event = envelope("event", name=name, data=data)
        with self.lock:
            self.sequence += 1
            self.history.append((self.sequence, event))

    def after(self, cursor):
        with self.lock:
            if cursor < 0 or cursor > self.sequence or (self.history and cursor < self.history[0][0] - 1):
                return [(self.sequence, envelope("event", name="timeline", data={}))]
            return [(seq, event) for seq, event in self.history if seq > cursor]


class Requests:
    """Persist acceptance before invoking mutating handlers.

    A crash between a business write and the receipt leaves 'unknown' rather
    than replaying a potentially side-effecting operation.
    """
    def __init__(self, service):
        self.service = service
        self.lock = Lock()
        self.pending = {}
        self.work = ThreadPoolExecutor(max_workers=8, thread_name_prefix="yunyi-rpc")
        self.read = ThreadPoolExecutor(max_workers=4, thread_name_prefix="yunyi-read")
        self.control = ThreadPoolExecutor(max_workers=2, thread_name_prefix="yunyi-control")
        with service.store.connect() as db:
            db.execute("UPDATE role_request SET state='unknown' WHERE state='running'")

    def _handle(self, packet):
        id, method = packet["id"], packet["method"]
        try:
            handler = self.service.handlers.get(method)
            if handler is None:
                raise UserError("未知的核心操作。")
            return envelope("response", id=id, result=handler(**packet["params"]))
        except UserError as exc:
            return envelope("response", id=id, error=str(exc))
        except (ValidationError, ValueError, TypeError):
            return envelope("response", id=id, error="输入格式有误，请检查所填字段。")
        except Exception as exc:
            logging.getLogger(__name__).warning("核心操作失败 (%s)", type(exc).__name__)
            return envelope("response", id=id, error="本地操作失败，请检查配置并重试。")

    def _finish(self, packet):
        response = self._handle(packet)
        try:
            encoded = json.dumps(response, ensure_ascii=False, separators=(",", ":"))
            if len(encoded) > 1024 * 1024:
                encoded = json.dumps(envelope("response", id=packet["id"],
                    error="操作已处理，结果过大，请刷新记录核对。"), ensure_ascii=False)
            with self.service.store.connect() as db:
                db.execute("UPDATE role_request SET state='complete',response=?,updated=CURRENT_TIMESTAMP WHERE id=?",
                           (encoded, packet["id"]))
            return response
        finally:
            with self.lock:
                self.pending.pop(packet["id"], None)

    async def invoke(self, packet):
        if not isinstance(packet, dict) or packet.get("kind") != "request" or not validator.is_valid(packet):
            raise HTTPException(400, "协议消息格式或版本无效。")
        id, method = packet["id"], packet["method"]
        if method in READS:
            return await asyncio.wrap_future(self.read.submit(self._handle, packet))
        fingerprint = hashlib.sha256(json.dumps([method, packet["params"]],
                                    sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
        with self.lock:
            with self.service.store.connect() as db:
                row = db.execute("SELECT * FROM role_request WHERE id=?", (id,)).fetchone()
                if row:
                    if row["fingerprint"] != fingerprint:
                        return envelope("response", id=id, error="不能用同一请求编号执行不同操作。")
                    if row["state"] == "complete":
                        return json.loads(row["response"])
                    if id not in self.pending:
                        return envelope("response", id=id, error="上次操作状态待核实，未自动重新执行。请查看任务或对话。")
                    future = self.pending[id]
                else:
                    db.execute("INSERT INTO role_request(id,fingerprint,state) VALUES (?,?,'running')", (id, fingerprint))
                    future = None
            if future is None:
                stopping = method in CONTROL or method == "surface.act" and packet["params"].get("action") == "stop"
                future = (self.control if stopping else self.work).submit(self._finish, packet)
                self.pending[id] = future
        return await asyncio.shield(asyncio.wrap_future(future))

    def close(self):
        for pool in (self.work, self.read, self.control):
            pool.shutdown(wait=False, cancel_futures=True)


def gateway(data, descriptor, *, service_factory=Service, on_shutdown=lambda: None):
    events = Events()
    service = service_factory(data, events.emit, defer_polling=True)
    broker = WorkerBroker(service.store)
    service.runtime.worker_broker = broker
    service.background.worker_broker = broker
    from .remote_execution import acp_spawn
    service.tasks.spawn = acp_spawn(broker)
    service.handlers["status"] = lambda: {"ready": True, "roles": {"server": "online", "worker": broker.status()}}
    from .role_web import BrowserSessions, install_browser
    browser = BrowserSessions(descriptor)
    service.handlers["web.open_local"] = browser.launch
    requests = Requests(service)
    mobile = None

    @asynccontextmanager
    async def lifespan(_):
        service.start_polling()
        events.emit("ready", {})
        mobile.restore()
        try:
            yield
        finally:
            try:
                mobile.stop(persist=False)
            except UserError:
                logging.getLogger(__name__).warning("局域网服务关闭待核实")
            broker.close()
            service.close()
            requests.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.service, app.state.broker = service, broker

    def authorize(headers, role):
        token = "Bearer " + descriptor[role + "_token"]
        if not hmac.compare_digest(headers.get("authorization", "").encode("utf-8"), token.encode("utf-8")):
            raise HTTPException(401, "未认证。")

    async def body(request: Request):
        size = request.headers.get("content-length")
        if size and (not size.isdecimal() or int(size) > MAX_PACKET):
            raise HTTPException(413, "请求过大。")
        # Limit streamed bodies too, not just a caller-supplied Content-Length.
        data = bytearray()
        async for chunk in request.stream():
            data.extend(chunk)
            if len(data) > MAX_PACKET:
                raise HTTPException(413, "请求过大。")
        try:
            value = json.loads(data)
        except (ValueError, UnicodeError, RecursionError):
            raise HTTPException(400, "请求格式无效。") from None
        if not isinstance(value, dict):
            raise HTTPException(400, "请求格式无效。")
        return value

    @app.get("/v1/health")
    async def health(request: Request):
        authorize(request.headers, "client")
        return {"ready": True, "epoch": descriptor["epoch"], "worker": broker.status()}

    @app.post("/v1/rpc")
    async def rpc(request: Request):
        authorize(request.headers, "client")
        packet = await body(request)
        # Trusted native management bypasses persistent request receipts: a
        # one-time pairing code must never be written to the role journal.
        method = packet.get("method") if isinstance(packet,dict) else None
        if isinstance(method,str) and method.startswith("mobile."):
            if not validator.is_valid(packet) or packet.get("kind")!="request":
                raise HTTPException(400,"协议消息格式无效。")
            try:
                result=await asyncio.to_thread(mobile.native,method,packet["params"])
                return envelope("response",id=packet["id"],result=result)
            except UserError as exc:
                return envelope("response",id=packet["id"],error=str(exc))
        return await requests.invoke(packet)

    async def event_stream(ws: WebSocket, still_authorized=lambda: True, reset=False):
        try:
            cursor = -1 if reset else int(ws.query_params.get("after", "-1"))
        except (HTTPException, ValueError):
            await ws.close(code=1008)
            return
        await ws.accept()
        # Receiver task ensures a disconnected, inactive subscriber gets
        # released even if there are no new events to write.
        receive = asyncio.create_task(ws.receive())
        try:
            while not receive.done() and still_authorized():
                for seq, event in events.after(cursor):
                    await ws.send_json({"seq": seq, "event": event})
                    cursor = seq
                await asyncio.sleep(.06)
        except (WebSocketDisconnect, RuntimeError, OSError):
            pass
        finally:
            receive.cancel()
            if not receive.done():
                try:
                    await ws.close(code=1008)
                except (RuntimeError, OSError):
                    pass

    @app.websocket("/v1/events")
    async def subscribe(ws: WebSocket):
        try:
            authorize(ws.headers, "client")
        except HTTPException:
            await ws.close(code=1008)
            return
        await event_stream(ws)

    from .role_mobile import MobileGateway
    mobile = MobileGateway(data, requests, events, body, event_stream, descriptor)
    app.state.mobile=mobile
    install_browser(app, browser, requests, body, authorize, event_stream)

    @app.post("/v1/worker/{action}")
    async def worker(action: str, request: Request):
        authorize(request.headers, "worker")
        data = await body(request)
        session = data.get("session")
        try:
            if action == "register":
                return broker.register(session, data.get("platform"), data.get("capabilities"))
            if action == "poll":
                return broker.poll(session, data.get("capacity"))
            if action == "finish":
                return broker.finish(session, data.get("id"), data.get("result"))
            if action == "unregister":
                broker.unregister(session)
                return {"accepted": True}
        except (UserError, TypeError, ValueError) as exc:
            raise HTTPException(409, str(exc)) from None
        raise HTTPException(404, "未知节点操作。")

    @app.post("/v1/control/{role}")
    async def stop(role: str, request: Request):
        authorize(request.headers, "client")
        if role == "worker":
            return broker.request_stop()
        if role == "server":
            on_shutdown()
            return {"stopping": True}
        raise HTTPException(404, "未知角色。")
    return app


def run_server(data):
    directory = runtime_directory(data)
    with exclusive_role(directory, "server") as acquired:
        if not acquired:
            return
        with socket.socket() as listener:
            port_file = directory / "server.port"
            try:
                preferred = int(port_file.read_text(encoding="ascii"))
                if not 1 <= preferred <= 65535:
                    preferred = 0
            except (OSError, ValueError):
                preferred = 0
            if os.name != "nt":
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                listener.bind((HOST, preferred))
            except OSError:
                listener.bind((HOST, 0))
            port_file.write_text(str(listener.getsockname()[1]), encoding="ascii")
            listener.listen(128)
            descriptor = write_descriptor(directory, listener.getsockname()[1])
            server = None

            def stop():
                server.should_exit = True

            try:
                app = gateway(data, descriptor, on_shutdown=stop)
                server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False,
                                                       timeout_graceful_shutdown=5))
                server.run(sockets=[listener])
            finally:
                (directory / "server.json").unlink(missing_ok=True)
