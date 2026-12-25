"""Desktop host adapter: stdio on the trusted Tauri side; HTTP/WS on Server side."""
import json
from concurrent.futures import ThreadPoolExecutor
import sys
from threading import Event, Lock, Thread
from time import monotonic, sleep

import httpx
from websockets.sync.client import connect

from .local_roles import auth, endpoint, ensure_server, exclusive_role, launch_role, ready_server, runtime_directory
from .protocol import envelope, validator


def run_client(data):
    directory = runtime_directory(data)
    descriptor = ensure_server(data, directory)
    # Do not require the node for ordinary chat. The independent worker lock
    # handles concurrent UI launches safely.
    with httpx.Client(trust_env=False, timeout=3) as http:
        health = http.get(endpoint(descriptor)+"/v1/health", headers=auth(descriptor,"client")).json()
    if not health.get("worker", {}).get("online"):
        launch_role("worker", data)
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    stopped = Event()
    lock = Lock()

    def write(packet):
        with lock:
            if not stopped.is_set():
                try:
                    print(json.dumps(packet,ensure_ascii=False,separators=(",",":")), flush=True)
                except (BrokenPipeError, OSError):
                    stopped.set()

    def events():
        cursor, epoch, connected = -1, None, None
        while not stopped.is_set():
            value = ready_server(directory)
            if not value:
                if connected is not False:
                    connected = False
                    write(envelope("event", name="core-offline", data={}))
                stopped.wait(.5)
                continue
            if connected is False:
                write(envelope("event", name="core-online", data={}))
            connected = True
            if epoch != value["epoch"]:
                epoch, cursor = value["epoch"], -1
                # Rehydrate existing streams and authoritative state from the
                # same timeline on every Server generation.
                write(envelope("event", name="timeline", data={}))
            try:
                url = endpoint(value).replace("http://", "ws://", 1) + f"/v1/events?after={cursor}"
                with connect(url, additional_headers=auth(value,"client"), proxy=None,
                             open_timeout=3, close_timeout=1, max_size=100*1024*1024) as ws:
                    while not stopped.is_set():
                        try:
                            entry = json.loads(ws.recv(timeout=1))
                        except TimeoutError:
                            continue
                        event = entry["event"]
                        if validator.is_valid(event):
                            cursor = entry["seq"]
                            write(event)
            except Exception:
                # A dropped subscription does not stop server work. A fresh
                # connection replays bounded events or asks for a snapshot.
                stopped.wait(.3)

    thread = Thread(target=events,daemon=True)
    thread.start()

    def rpc(packet):
        id = packet["id"]
        deadline = monotonic() + 45
        while not stopped.is_set():
            value = ready_server(directory)
            if value:
                try:
                    with httpx.Client(trust_env=False, timeout=httpx.Timeout(6, read=None)) as http:
                        response = http.post(endpoint(value)+"/v1/rpc", headers=auth(value,"client"), json=packet)
                        if response.status_code == 200:
                            write(response.json())
                            return
                        if response.status_code not in (401, 503):
                            write(envelope("response",id=id,error="服务端拒绝请求。"))
                            return
                except (httpx.HTTPError, ValueError):
                    # Always retry the same request envelope, never a new
                    # request ID. Server receipts prevent duplicate execution.
                    pass
            if monotonic() > deadline:
                break
            stopped.wait(.25)
        write(envelope("response",id=id,error="服务端暂不可达，请检查任务状态，未重复提交。"))

    work = ThreadPoolExecutor(max_workers=8)
    control = ThreadPoolExecutor(max_workers=4)
    try:
        write(envelope("event",name="ready",data={}))
        for line in sys.stdin:
            try:
                packet = json.loads(line)
                if not validator.is_valid(packet) or packet["kind"] != "request":
                    raise ValueError()
            except (ValueError, RecursionError):
                write(envelope("event",name="notice",data={"text":"协议消息格式无效。"}))
                continue
            fast = packet["method"] in {"status","timeline","chat.stop","agent.cancel","trust.emergency_stop","background.stop_run"}
            fast = fast or packet["method"]=="surface.act" and packet["params"].get("action")=="stop"
            (control if fast else work).submit(rpc,packet)
    finally:
        stopped.set()
        # The UI owns the adapter only. A blocked HTTP request may still be
        # completing on the independent Server; terminate this adapter without
        # waiting for an answer or killing either other role.
        work.shutdown(wait=False,cancel_futures=True)
        control.shutdown(wait=False,cancel_futures=True)
        import os
        os._exit(0)


def command(data, role):
    directory = runtime_directory(data)
    value = ready_server(directory)
    if not value:
        if role == "stop-worker":
            (directory / "worker.stop").touch()
            print(json.dumps({"worker":"stop_requested"}))
        else:
            with exclusive_role(directory, "worker") as idle:
                print(json.dumps({"server":"offline","worker":"offline" if idle else "waiting_for_server"}))
        return
    with httpx.Client(trust_env=False,timeout=5) as http:
        url=endpoint(value)
        headers=auth(value,"client")
        if role == "status":
            result=http.get(url+"/v1/health",headers=headers).json()
            print(json.dumps({"server":"online","worker":result["worker"]},ensure_ascii=False))
        else:
            target=role.removeprefix("stop-")
            if target == "worker":
                (directory / "worker.stop").touch()
            response=http.post(url+"/v1/control/"+target,headers=headers)
            response.raise_for_status()
            print(json.dumps(response.json(),ensure_ascii=False))


def open_web(data):
    """Trusted OS launch; use a one-time browser ticket, never a role token."""
    import webbrowser
    directory = runtime_directory(data)
    value = ensure_server(data, directory)
    with httpx.Client(trust_env=False, timeout=5) as http:
        headers = auth(value, "client")
        url = endpoint(value)
        health = http.get(url + "/v1/health", headers=headers)
        health.raise_for_status()
        if not health.json().get("worker", {}).get("online"):
            launch_role("worker", data)
        ticket = http.post(url + "/v1/web/ticket", headers=headers)
        if not ticket.is_success:
            raise SystemExit("网页端尚未就绪，请构建前端后重试。")
        # A fragment never reaches the HTTP request or access log.
        if not webbrowser.open(ticket.json()["url"], new=2):
            raise SystemExit("无法打开系统浏览器。")
