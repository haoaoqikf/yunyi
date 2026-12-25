import argparse
import json
import logging
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Lock

from pydantic import ValidationError

from yunyi_core.errors import UserError
from yunyi_core.protocol import envelope, validator
from yunyi_core.service import Service


def main():
    parser = argparse.ArgumentParser(description="云仪独立角色进程")
    parser.add_argument("--role", choices=["stdio", "client", "server", "worker", "status", "stop-server", "stop-worker", "web"], default="stdio")
    parser.add_argument("--data-dir", type=Path)
    args = parser.parse_args()
    if args.data_dir is None:
        override = os.environ.get("YUNYI_DATA_DIR")
        args.data_dir = Path(override) if override is not None else Path.home() / ".yunyi"
    if not args.data_dir.is_absolute():
        parser.error("数据目录须为绝对路径")
    if args.role == "server":
        from yunyi_core.role_server import run_server
        run_server(args.data_dir)
        return
    if args.role == "worker":
        from yunyi_core.role_worker import run_worker
        run_worker(args.data_dir)
        return
    if args.role == "client":
        from yunyi_core.role_client import run_client
        run_client(args.data_dir)
        return
    if args.role == "web":
        from yunyi_core.role_client import open_web
        open_web(args.data_dir)
        return
    if args.role != "stdio":
        from yunyi_core.role_client import command
        command(args.data_dir, args.role)
        return
    from yunyi_core.local_roles import exclusive_role, runtime_directory
    with exclusive_role(runtime_directory(args.data_dir), "server") as acquired:
        if not acquired:
            parser.error("该数据目录已有服务端运行。")
        stdio(args.data_dir)


def stdio(data_dir):
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    lock = Lock()

    def write(value):
        line = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        with lock:
            print(line, flush=True)

    def emit(name, data):
        write(envelope("event", name=name, data=data))

    service = Service(data_dir, emit, defer_polling=True)

    def handle(req):
        id = req["id"]
        try:
            method = service.handlers.get(req["method"])
            if method is None:
                raise UserError("未知的核心操作。")
            result = method(**req["params"])
            write(envelope("response", id=id, result=result))
        except UserError as exc:
            write(envelope("response", id=id, error=str(exc)))
        except (ValidationError, ValueError, TypeError):
            write(envelope("response", id=id, error="输入格式有误，请检查所填字段。"))
        except Exception:
            logging.error("核心操作失败")
            write(envelope("response", id=id, error="本地操作失败，请检查配置并重试。"))

    try:
        emit("ready", {})
        service.start_polling()
        with ThreadPoolExecutor(max_workers=8) as pool, ThreadPoolExecutor(max_workers=1) as control:
            for line in sys.stdin:
                try:
                    req = json.loads(line)
                    if not validator.is_valid(req) or req["kind"] != "request":
                        raise ValueError
                except (ValueError, RecursionError):
                    emit("notice", {"text": "协议消息格式或版本无效。"})
                    continue
                stopping = req["method"] == "surface.act" and req["params"].get("action") == "stop"
                target = control if stopping or req["method"] in {"chat.stop", "agent.cancel", "trust.emergency_stop"} else pool
                target.submit(handle, req)
    finally:
        service.close()


if __name__ == "__main__":
    main()
