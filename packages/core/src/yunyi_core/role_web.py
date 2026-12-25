"""Same-machine browser entry. Browser credentials are never native role tokens."""
from pathlib import Path
from threading import Lock
import hashlib
import mimetypes
import secrets
import sys
import time
import webbrowser

from fastapi import HTTPException, Request, WebSocket
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .errors import UserError
from .local_roles import HOST, endpoint

# Browser sessions are scoped to this Server generation, not persisted secrets.
TICKET_TTL = 90
SESSION_TTL = 12 * 3600
MAX_SESSIONS = 32
WEB_MARKER = '<meta name="yunyi-client" content="web">'
WEB_POLICY = ("default-src 'self'; script-src 'self' 'unsafe-inline' data: blob:; "
              "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
              "media-src 'self' blob: data:; font-src 'self' data:; "
              "connect-src 'self'; frame-src 'self' blob: data: about:; "
              "worker-src 'self' blob:; object-src 'none'; base-uri 'none'; "
              "form-action 'none'; frame-ancestors 'none'")
# The trusted local user has the same application rights on both clients;
# process lifecycle/worker credentials remain native-only.
WEB_METHODS = frozenset({
    "status", "timeline", "history.search", "history.inspect", "history.question_body",
    "history.answer_body", "runs.overview", "runs.inspect", "background.stop_run",
    "resource.get", "workspace.open_content", "workspace.plan_layout", "panel.open_table",
    "resource.preview_table", "settings", "provider.save", "provider.delete", "provider.select",
    "provider.test", "background.save", "background.get", "background.action", "discovery.dismiss",
    "chat.send", "chat.submission_status", "chat.retry", "chat.retry_flowchart", "chat.retry_web_source",
    "chat.chart_style", "chat.figure_layout", "chat.stop", "workbench.update", "workbench.get",
    "structured.get", "structured.compare", "structured.action", "memory.save", "workspace.configure",
    "config.list", "config.undo", "config.history", "surface.act", "agent.cancel",
    "trust.emergency_stop", "acp.status", "acp.default", "acp.install", "acp.probe",
    "adapter.configure", "task.prepare", "task.confirm", "task.permission", "task.cancel",
})


def web_dist():
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS) / "yunyi_core/web"
    return Path(__file__).resolve().parents[4] / "apps/desktop/dist"


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


class BrowserSessions:
    def __init__(self, descriptor, dist=None):
        self.origin = endpoint(descriptor)
        self.host = f"{HOST}:{descriptor['port']}"
        self.cookie = f"yunyi_web_{descriptor['port']}"
        self.dist = Path(dist) if dist is not None else web_dist()
        self.tickets = {}
        self.sessions = {}
        self.lock = Lock()

    @property
    def available(self):
        return (self.dist / "index.html").is_file() and (self.dist / "assets").is_dir()

    def _prune(self):
        now = time.monotonic()
        for entries in (self.tickets, self.sessions):
            for key, expires in list(entries.items()):
                if expires <= now:
                    del entries[key]

    def ticket(self):
        if not self.available:
            raise UserError("网页端尚未构建，请先构建云仪前端。")
        token = secrets.token_urlsafe(32)
        with self.lock:
            self._prune()
            if len(self.tickets) >= MAX_SESSIONS:
                self.tickets.pop(next(iter(self.tickets)))
            self.tickets[digest(token)] = time.monotonic() + TICKET_TTL
        return self.origin + "/web/#ticket=" + token

    def exchange(self, token):
        if not isinstance(token, str) or len(token) > 128:
            return None
        with self.lock:
            self._prune()
            if self.tickets.pop(digest(token), None) is None:
                return None
            if len(self.sessions) >= MAX_SESSIONS:
                self.sessions.pop(next(iter(self.sessions)))
            session = secrets.token_urlsafe(32)
            self.sessions[digest(session)] = time.monotonic() + SESSION_TTL
            return session

    def host_check(self, headers):
        if headers.get("host") != self.host:
            raise HTTPException(403, "只允许本机云仪地址。")

    def origin_check(self, headers, *, websocket=False):
        self.host_check(headers)
        if headers.get("origin") != self.origin:
            raise HTTPException(403, "来源不匹配。")
        if not websocket and headers.get("x-yunyi-web") != "1":
            raise HTTPException(403, "浏览器请求缺少校验。")

    def valid(self, token):
        if not isinstance(token, str) or len(token) > 128:
            return False
        with self.lock:
            self._prune()
            return digest(token) in self.sessions

    def authorize(self, request, *, websocket=False):
        self.origin_check(request.headers, websocket=websocket)
        if not self.valid(request.cookies.get(self.cookie)):
            raise HTTPException(401, "网页会话已失效，请从桌面或命令行重新打开网页端。")

    def sign_out(self, token):
        if token:
            with self.lock:
                self.sessions.pop(digest(token), None)

    def launch(self):
        if not webbrowser.open(self.ticket(), new=2):
            raise UserError("无法打开系统浏览器，请使用命令行启动网页端。")
        return {"opened": True}


def install_browser(app, browser, requests, body, authorize_native, subscribe):
    """Mount a separate authenticated browser lane on the same loopback gateway."""
    # Windows registry MIME mappings must not turn an ES module into text/plain.
    mimetypes.add_type("text/javascript", ".js")
    # Mount known build directories even if the source application builds the
    # frontend after the Server starts. The HTML entry checks availability.
    app.mount("/assets", StaticFiles(directory=browser.dist / "assets", check_dir=False), name="web-assets")
    # Never expose data directory or project filesystem.
    app.mount("/third-party", StaticFiles(directory=browser.dist / "third-party", check_dir=False), name="third-party")

    @app.get("/web/")
    async def web_index(request: Request):
        browser.host_check(request.headers)
        if not browser.available:
            raise HTTPException(503, "网页端尚未构建。")
        index = (browser.dist / "index.html").read_text(encoding="utf-8")
        return HTMLResponse(index.replace("</head>", WEB_MARKER + "</head>", 1),
            headers={"Cache-Control": "no-store", "Content-Security-Policy": WEB_POLICY.replace("connect-src 'self'", f"connect-src 'self' ws://{browser.host}"),
                     "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
                     "X-Frame-Options": "DENY"})

    @app.post("/v1/web/ticket")
    async def ticket(request: Request):
        authorize_native(request.headers, "client")
        browser.host_check(request.headers)
        try:
            return JSONResponse({"url": browser.ticket()}, headers={"Cache-Control": "no-store"})
        except UserError as exc:
            raise HTTPException(503, str(exc)) from None

    @app.post("/web/session")
    async def session(request: Request):
        browser.origin_check(request.headers)
        # Tickets are tiny; never accept a full application RPC body here.
        if request.headers.get("content-length", "").isdigit() and int(request.headers["content-length"]) > 1024:
            raise HTTPException(413)
        raw = bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw) > 1024:
                raise HTTPException(413)
        import json
        try:
            value = json.loads(raw)
            token = browser.exchange(value.get("ticket") if isinstance(value, dict) else None)
        except (ValueError, UnicodeError):
            token = None
        if not token:
            raise HTTPException(401, "一次性连接码无效或已过期。")
        response = JSONResponse({"ready": True}, headers={"Cache-Control": "no-store"})
        # Loopback HTTP deliberately has no network exposure. SameSite and exact
        # Origin guard every browser mutation, including WS handshakes.
        response.set_cookie(browser.cookie, token, httponly=True, samesite="strict",
                            path="/web", max_age=SESSION_TTL)
        return response

    @app.post("/web/status")
    async def status(request: Request):
        browser.authorize(request)
        return JSONResponse({"ready": True}, headers={"Cache-Control": "no-store"})

    @app.post("/web/logout")
    async def logout(request: Request):
        browser.origin_check(request.headers)
        browser.sign_out(request.cookies.get(browser.cookie))
        response = JSONResponse({"ready": False}, headers={"Cache-Control": "no-store"})
        response.delete_cookie(browser.cookie, path="/web", httponly=True, samesite="strict")
        return response

    @app.post("/web/rpc")
    async def rpc(request: Request):
        browser.authorize(request)
        packet = await body(request)
        method = packet.get("method")
        if not isinstance(method, str) or method not in WEB_METHODS or method not in requests.service.handlers:
            raise HTTPException(403, "此操作仅在受支持的客户端可用。")
        result = await requests.invoke(packet)
        return JSONResponse(result, headers={"Cache-Control": "no-store"})

    @app.websocket("/web/events")
    async def web_events(ws: WebSocket):
        try:
            browser.authorize(ws, websocket=True)
        except HTTPException:
            await ws.close(code=1008)
            return
        await subscribe(ws, lambda: browser.valid(ws.cookies.get(browser.cookie)))
