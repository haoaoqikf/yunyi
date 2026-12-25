"""Opt-in LAN TLS ingress. Never expose the native/Worker/Browser gateways."""
import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import io
import ipaddress
import json
import logging
import os
from pathlib import Path
import re
import secrets
import socket
from threading import RLock, Thread
from time import monotonic, sleep
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, WebSocket
from fastapi.responses import JSONResponse
import uvicorn

from .errors import UserError
from .local_roles import runtime_directory
from .protocol import validator

log = logging.getLogger(__name__)
PRIVATE = tuple(ipaddress.ip_network(x) for x in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
PORT = 17680
TICKET_TTL = 120
MAX_DEVICES = 16
TOKEN = re.compile(r"^[A-Za-z0-9_-]{43}$")
REQUEST_ID = re.compile(r"^[0-9a-fA-F-]{36}$")
# Mobile devices can use ordinary capabilities and existing server authorization.
# Root execution grants, provider changes, ACP installation, role control and
# approval of privileged/external actions stay at the trusted desktop.
MOBILE_METHODS = frozenset({
    "status", "timeline", "history.search", "history.inspect", "history.question_body",
    "history.answer_body", "runs.overview", "runs.inspect", "resource.get", "resource.preview_table",
    "workspace.open_content", "workspace.plan_layout", "panel.open_table", "settings",
    "background.get", "background.action", "background.stop_run", "discovery.dismiss",
    "chat.send", "chat.submission_status", "chat.retry", "chat.retry_flowchart", "chat.retry_web_source",
    "chat.chart_style", "chat.figure_layout", "chat.stop", "workbench.update", "workbench.get",
    "structured.get", "structured.compare", "structured.action", "agent.cancel",
    "trust.emergency_stop", "acp.status", "task.cancel",
})


def private_address(value):
    try:
        address = ipaddress.IPv4Address(value)
        return any(address in network for network in PRIVATE)
    except (ValueError, TypeError):
        return False


def interfaces():
    import psutil
    result = {}
    try:
        stats = psutil.net_if_stats()
        addresses = psutil.net_if_addrs()
    except OSError:
        return {}
    for name, entries in addresses.items():
        if not stats.get(name) or not stats[name].isup:
            continue
        for item in entries:
            if item.family != socket.AF_INET or not private_address(item.address) or not item.netmask:
                continue
            try:
                network = ipaddress.IPv4Network((item.address, item.netmask), strict=False)
            except (ValueError, TypeError):
                continue
            # Broad/non-private routed networks are not a LAN trust boundary.
            if any(network.subnet_of(private) for private in PRIVATE):
                result[item.address] = network
    return result


def digest(token):
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def private_write(path, value):
    temp = path.with_name(path.name + "." + secrets.token_hex(8))
    fd = os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        with os.fdopen(fd, "wb") as out:
            out.write(value)
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def certificate(directory: Path, address: str):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID
    cert_path, key_path = directory / "mobile-cert.pem", directory / "mobile-key.pem"
    try:
        cert = x509.load_pem_x509_certificate(cert_path.read_bytes())
        key = serialization.load_pem_private_key(key_path.read_bytes(), password=None)
        valid = (cert.not_valid_after_utc > datetime.now(timezone.utc) + timedelta(days=7)
                 and ipaddress.IPv4Address(address) in cert.extensions.get_extension_for_class(
                    x509.SubjectAlternativeName).value.get_values_for_type(x509.IPAddress)
                 and cert.public_key().public_numbers() == key.public_key().public_numbers())
    except (OSError, ValueError, x509.ExtensionNotFound, AttributeError, TypeError):
        valid = False
    if not valid:
        key = ec.generate_private_key(ec.SECP256R1())
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Yunyi LAN")])
        now = datetime.now(timezone.utc)
        cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(minutes=5))
            .not_valid_after(now+timedelta(days=365))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.IPv4Address(address))]),critical=False)
            .add_extension(x509.BasicConstraints(ca=False,path_length=None),critical=True)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]),critical=False)
            .sign(key,hashes.SHA256()))
        private_write(key_path,key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
        private_write(cert_path,cert.public_bytes(serialization.Encoding.PEM))
    return str(cert_path),str(key_path),cert.fingerprint(hashes.SHA256()).hex()


class MobileGateway:
    def __init__(self, directory, requests, events, body, event_stream, descriptor):
        self.directory = runtime_directory(directory)
        self.requests, self.events, self.body, self.event_stream = requests, events, body, event_stream
        self.store = requests.service.store
        self.descriptor = descriptor
        self.control = RLock()
        self.ticket_lock = RLock()
        self.server = self.thread = self.config = None
        self.identity = None
        self.ticket = None
        self.error = None
        self.path = self.directory / "mobile-settings.json"

    def _save(self, config):
        private_write(self.path,json.dumps(config,ensure_ascii=False).encode("utf-8"))

    def restore(self):
        try:
            config=json.loads(self.path.read_text(encoding="utf-8"))
            if config.get("enabled") is True:
                self.enable(config["host"],config["port"],persist=False)
        except FileNotFoundError:
            pass
        except (OSError,ValueError,TypeError,KeyError,UserError):
            self.error="原局域网地址不可用，请在电脑重新选择网络。"

    def status(self):
        with self.store.connect() as db:
            devices=[dict(row) for row in db.execute("SELECT id,name,created,revoked,identity FROM mobile_device ORDER BY rowid DESC")]
        return {"enabled":bool(self.server and self.server.started and self.thread and self.thread.is_alive()),
                "interfaces":list(interfaces()),"address":self.config["host"] if self.config else None,
                "port":self.config["port"] if self.config else None,"identity":self.identity,
                "devices":[{**d,"active":d["revoked"] is None and d["identity"]==self.identity} for d in devices],
                "error":self.error}

    def enable(self, host, port=PORT, *, persist=True):
        found=interfaces()
        if not isinstance(host,str) or host not in found or type(port) is not int or not 1024<=port<=65535:
            raise UserError("请选择电脑实际存在的私有局域网 IPv4 地址及有效端口。")
        with self.control:
            if self.thread and self.thread.is_alive():
                if self.config=={"enabled":True,"host":host,"port":port}:
                    return self.status()
                raise UserError("请先关闭当前局域网连接，再切换地址。")
            listener=socket.socket(socket.AF_INET,socket.SOCK_STREAM)
            try:
                if os.name=="nt" and hasattr(socket,"SO_EXCLUSIVEADDRUSE"):
                    listener.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
                elif os.name!="nt":
                    listener.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
                listener.bind((host,port));listener.listen(64)
                cert,key,identity=certificate(self.directory,host)
                config={"enabled":True,"host":host,"port":port}
                app=self._app(config,found[host],identity)
                server=uvicorn.Server(uvicorn.Config(app,ssl_certfile=cert,ssl_keyfile=key,log_level="warning",
                    access_log=False,proxy_headers=False,timeout_graceful_shutdown=3))
                self.config,self.identity,self.server=config,identity,server
                self.thread=Thread(target=server.run,kwargs={"sockets":[listener]},daemon=True,name="yunyi-lan")
                self.thread.start()
                until=monotonic()+5
                while not server.started and self.thread.is_alive() and monotonic()<until:
                    sleep(.03)
                if not server.started:
                    server.should_exit=True
                    raise UserError("无法启动局域网 TLS 服务。")
                if persist:
                    self._save(config)
                self.error=None
                return self.status()
            except (OSError,ValueError,UserError) as exc:
                if self.server:
                    self.server.should_exit=True
                listener.close()
                self.error="局域网接入启动失败。"
                raise UserError("无法启动局域网服务，请核对端口占用或证书。") from None

    def stop(self, *, persist=True):
        with self.control:
            if persist:
                self._save({"enabled":False})
            with self.ticket_lock:
                self.ticket=None
            if self.server:
                self.server.should_exit=True
            if self.thread and self.thread.is_alive():
                self.thread.join(timeout=5)
            if self.thread and self.thread.is_alive():
                raise UserError("局域网服务仍在关闭，请稍后重试。")
            self.server=self.thread=self.config=None
            self.error=None
        return self.status()

    def pairing(self):
        if not self.status()["enabled"]:
            raise UserError("请先开启局域网移动端。")
        from qrcode import QRCode
        from qrcode.image.svg import SvgPathImage
        token=secrets.token_urlsafe(32)
        with self.ticket_lock:
            self.ticket=(digest(token),monotonic()+TICKET_TTL)
        payload={"version":1,"host":self.config["host"],"port":self.config["port"],"pin":self.identity,"ticket":token}
        # Compact, copyable JSON QR; no native role token.
        text=json.dumps(payload,separators=(",",":"))
        qr=QRCode(box_size=4,border=4,image_factory=SvgPathImage)
        qr.add_data(text);qr.make(fit=True)
        out=io.BytesIO();qr.make_image().save(out)
        return {"pairing":text,"qr":"data:image/svg+xml;base64,"+base64.b64encode(out.getvalue()).decode("ascii"),
                "expires_in":TICKET_TTL}

    def revoke(self, id):
        if not isinstance(id,str):
            raise UserError("设备标识不合法。")
        with self.store.connect() as db:
            db.execute("UPDATE mobile_device SET revoked=CURRENT_TIMESTAMP WHERE id=? AND revoked IS NULL",(id,))
        return self.status()

    def native(self, method, params):
        if method=="mobile.status" and not params:
            return self.status()
        if method=="mobile.enable" and set(params)<= {"host","port"} and "host" in params:
            return self.enable(**params)
        if method=="mobile.disable" and not params:
            return self.stop()
        if method=="mobile.pair" and not params:
            return self.pairing()
        if method=="mobile.revoke" and set(params)=={"id"}:
            return self.revoke(params["id"])
        raise UserError("未知的移动设备管理操作。")

    def _app(self, config, network, identity):
        app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None)
        expected=f"{config['host']}:{config['port']}"

        def peer(request):
            try:
                valid=request.client is not None and ipaddress.IPv4Address(request.client.host) in network
            except (ValueError, TypeError):
                valid=False
            if not valid or request.headers.get("host")!=expected or request.headers.get("origin"):
                raise HTTPException(403,"仅允许已配对的同一局域网原生设备。")

        def device(request):
            peer(request)
            header=request.headers.get("authorization","")
            token=header.removeprefix("Bearer ")
            if not header.startswith("Bearer ") or not TOKEN.fullmatch(token):
                raise HTTPException(401,"设备未认证。")
            with self.store.connect() as db:
                row=db.execute("SELECT id FROM mobile_device WHERE token_digest=? AND identity=? AND revoked IS NULL",
                               (digest(token),identity)).fetchone()
            if not row:
                raise HTTPException(401,"设备凭据失效，请重新配对。")
            return row["id"]

        def still_valid(id):
            with self.store.connect() as db:
                return bool(db.execute("SELECT 1 FROM mobile_device WHERE id=? AND identity=? AND revoked IS NULL",(id,identity)).fetchone())

        @app.post("/mobile/pair")
        async def exchange(request: Request):
            peer(request)
            raw=bytearray()
            async for chunk in request.stream():
                raw.extend(chunk)
                if len(raw)>2048:
                    raise HTTPException(413,"配对请求过大。")
            try:
                value=json.loads(raw)
                code,name=value["ticket"],value["name"]
                if not isinstance(code,str) or not TOKEN.fullmatch(code) or not isinstance(name,str) or not 1<=len(name.strip())<=60 or not name.isprintable():
                    raise ValueError()
            except (ValueError,KeyError,TypeError,RecursionError):
                raise HTTPException(400,"无效配对请求。") from None
            with self.ticket_lock,self.store.connect() as db:
                grant=self.ticket
                if not grant or monotonic()>grant[1] or not hmac.compare_digest(digest(code),grant[0]):
                    raise HTTPException(401,"配对码无效或过期。")
                if db.execute("SELECT count(*) FROM mobile_device WHERE identity=? AND revoked IS NULL",(identity,)).fetchone()[0]>=MAX_DEVICES:
                    raise HTTPException(409,"设备数量已达上限，请先撤销旧设备。")
                token=secrets.token_urlsafe(32)
                id=uuid4().hex
                db.execute("INSERT INTO mobile_device(id,name,identity,token_digest) VALUES (?,?,?,?)",
                           (id,name.strip(),identity,digest(token)))
                self.ticket=None
            return JSONResponse({"device_id":id,"token":token,"identity":identity},headers={"Cache-Control":"no-store"})

        @app.post("/mobile/logout")
        async def logout(request:Request):
            id=device(request)
            self.revoke(id)
            return JSONResponse({"revoked":True},headers={"Cache-Control":"no-store"})

        @app.get("/mobile/status")
        async def status(request:Request):
            id=device(request)
            return JSONResponse({"ready":True,"epoch":self.descriptor["epoch"],"device_id":id,"identity":identity},
                                headers={"Cache-Control":"no-store"})

        @app.post("/mobile/rpc")
        async def rpc(request:Request):
            id=device(request)
            packet=await self.body(request)
            if not validator.is_valid(packet) or packet.get("kind")!="request" or not REQUEST_ID.fullmatch(packet["id"]):
                raise HTTPException(400,"移动端消息协议不合法。")
            if packet["method"] not in MOBILE_METHODS:
                raise HTTPException(403,"此操作需要在已连接的电脑端完成。")
            original=packet["id"]
            # Request receipts are isolated per authenticated device; stable
            # 64-character digest remains within protocol ID bounds.
            scoped=hashlib.sha256((id+":"+original).encode()).hexdigest()
            result=await self.requests.invoke({**packet,"id":scoped})
            return JSONResponse({**result,"id":original},headers={"Cache-Control":"no-store"})

        @app.websocket("/mobile/events")
        async def events(ws:WebSocket):
            try:
                id=device(ws)
            except HTTPException:
                await ws.close(code=1008)
                return
            await self.event_stream(ws,lambda:still_valid(id),reset=ws.query_params.get("epoch")!=self.descriptor["epoch"])
        return app
