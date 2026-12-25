"""Independent local execution process; it never opens the business database."""
import asyncio
import base64
from dataclasses import asdict
import json
import os
from pathlib import Path
import subprocess
from time import monotonic
from uuid import uuid4

import httpx

from .local_roles import auth, endpoint, exclusive_role, read_descriptor, runtime_directory
from .role_broker import CAPABILITIES

WORKSPACE_OPS = frozenset({"working_dir", "read_bytes", "write_bytes", "stat", "list_dir",
                            "make_dir", "remove", "exists", "realpath", "run"})
READ_OPS = frozenset({"working_dir", "read_bytes", "stat", "list_dir", "exists", "realpath"})
PROCESS_OPS = frozenset({"start", "poll", "wait", "write", "read", "communicate", "close"})


class LocalExecutor:
    def __init__(self):
        self.processes = {}
        self.windows = os.name == "nt"

    async def workspace(self, op, data):
        from pydantic_ai.workspaces import Workspace, ReadOnlyWorkspace
        if self.windows:
            from pydantic_ai.workspaces import WindowsWorkspaceBackend as Backend
        else:
            from pydantic_ai.workspaces import LocalWorkspaceBackend as Backend
        root = Path(data["root"])
        if not root.is_absolute() or not root.is_dir():
            raise FileNotFoundError("执行节点工作目录不存在。")
        readonly = data["read_only"]
        if op == "trash":
            if readonly is not False:
                raise PermissionError("只读范围不能处理回收站。")
            from send2trash import send2trash
            root = root.resolve()
            targets = [Path(target).resolve() for target in data["targets"]]
            if not 1 <= len(targets) <= 20 or any(target != root and root not in target.parents for target in targets):
                raise PermissionError("节点拒绝项目范围之外的回收站操作。")
            await asyncio.to_thread(send2trash, [str(path) for path in targets])
            return None
        if type(readonly) is not bool or op not in WORKSPACE_OPS or readonly and op not in READ_OPS:
            raise PermissionError("只读工作范围不允许当前执行操作。")
        backend = Workspace(Backend(root))
        if readonly:
            backend = ReadOnlyWorkspace(backend)
        args = data.get("args", {})
        if op == "read_bytes":
            raw = await backend.read_bytes(args["path"])
            if len(raw) > 32 * 1024 * 1024:
                raise ValueError("节点文件超过传输限制。")
            return base64.b64encode(raw).decode("ascii")
        if op == "write_bytes":
            raw = base64.b64decode(args["data"], validate=True)
            if len(raw) > 32 * 1024 * 1024:
                raise ValueError("节点文件超过传输限制。")
            return await backend.write_bytes(args["path"], raw)
        if op == "stat":
            return asdict(await backend.stat(args["path"]))
        if op == "list_dir":
            return [asdict(entry) for entry in await backend.list_dir(args["path"])]
        if op == "working_dir":
            return await backend.working_dir()
        if op == "run":
            return asdict(await backend.run(args["command"], shell=args.get("shell", False),
                            env=args.get("env"), timeout=args.get("timeout") or 120,
                            cwd=args.get("cwd")))
        return await getattr(backend, op)(args["path"])

    def _job_object(self, process):
        if not self.windows:
            return None
        import win32api, win32con, win32job
        job = win32job.CreateJobObject(None, "Local\\yunyi-worker-" + uuid4().hex)
        try:
            limit = win32job.QueryInformationJobObject(job, win32job.JobObjectExtendedLimitInformation)
            limit["BasicLimitInformation"]["LimitFlags"] |= win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            win32job.SetInformationJobObject(job, win32job.JobObjectExtendedLimitInformation, limit)
            handle = win32api.OpenProcess(win32con.PROCESS_SET_QUOTA | win32con.PROCESS_TERMINATE, False, process.pid)
            try:
                win32job.AssignProcessToJobObject(job, handle)
            finally:
                handle.Close()
            return job
        except BaseException:
            job.Close()
            raise

    async def close_process(self, id):
        entry = self.processes.pop(id, None)
        if not entry:
            return
        process, job, _ = entry
        if job:
            job.Close()
        elif process.returncode is None:
            if self.windows:
                process.kill()
            else:
                import signal
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
        try:
            await asyncio.wait_for(process.wait(), 5)
        except TimeoutError:
            if process.returncode is None:
                process.kill()
                try:
                    await asyncio.wait_for(process.wait(), 2)
                except TimeoutError:
                    # The process tree was signalled but a stuck pipe is not a
                    # verified exit. Do not hang the node heartbeat.
                    raise RuntimeError("执行进程退出待核实。") from None

    async def process(self, kind, op, data):
        if op not in PROCESS_OPS:
            raise ValueError("未知的进程操作。")
        if op == "start":
            argv = data["argv"]
            cwd = Path(data["cwd"])
            if not isinstance(argv, list) or not argv or not all(isinstance(s, str) for s in argv):
                raise ValueError("执行程序无效。")
            if not cwd.is_absolute() or not cwd.is_dir() or len(self.processes) >= 12:
                raise ValueError("执行目录不可用或节点进程名额已满。")
            process = await asyncio.create_subprocess_exec(*argv, cwd=cwd, env=data.get("env"),
                         stdin=asyncio.subprocess.PIPE if kind == "acp_process" else asyncio.subprocess.DEVNULL,
                         stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
                         creationflags=subprocess.CREATE_NO_WINDOW if self.windows else 0,
                         start_new_session=not self.windows, limit=8*1024*1024)
            try:
                job = self._job_object(process)
            except BaseException:
                process.kill()
                await process.wait()
                raise
            id = uuid4().hex
            self.processes[id] = (process, job, kind)
            return {"id": id}
        id = data["id"]
        entry = self.processes.get(id)
        if not entry or entry[2] != kind:
            if op == "close":
                return None
            raise ValueError("执行进程已不存在，状态待核实。")
        process = entry[0]
        if op == "close":
            await self.close_process(id)
        elif op == "poll":
            return process.returncode
        elif op == "wait":
            return await process.wait()
        elif op == "communicate" and kind == "background_process":
            # Read bounded output without allowing a task to fill Worker
            # memory; close the process tree on overflow or cancellation.
            async def collect():
                chunks = bytearray()
                while chunk := await process.stdout.read(8192):
                    chunks.extend(chunk)
                    if len(chunks) > 65536:
                        await self.close_process(id)
                        raise ValueError("后台脚本输出超过允许大小。")
                await process.wait()
                return {"stdout": base64.b64encode(chunks).decode(), "returncode": process.returncode}
            try:
                return await asyncio.wait_for(collect(), data["timeout"])
            except (TimeoutError, asyncio.CancelledError):
                await self.close_process(id)
                raise
        elif op == "write" and kind == "acp_process":
            line = json.dumps(data["message"], ensure_ascii=False, separators=(",", ":")).encode()+b"\n"
            if len(line) > 8*1024*1024:
                raise ValueError("ACP 消息过大。")
            process.stdin.write(line)
            await process.stdin.drain()
        elif op == "read" and kind == "acp_process":
            line = await process.stdout.readline()
            return json.loads(line) if line else None
        else:
            raise ValueError("进程操作与能力不匹配。")

    async def execute(self, operation, data):
        kind, sep, op = operation.partition(".")
        if not sep:
            raise ValueError("未知执行能力。")
        if kind == "workspace":
            return await self.workspace(op, data)
        if kind in ("background_process", "acp_process"):
            return await self.process(kind, op, data)
        if not self.windows:
            raise ValueError("此能力仅在 Windows 节点可用。")
        if operation == "computer_specs.query":
            from .agent.computer_specs import query_computer_specs
            return await query_computer_specs()
        if operation == "audio.control":
            from .agent.audio import AudioAction, output_audio
            return await asyncio.to_thread(output_audio, AudioAction(data["action"]), data.get("volume"))
        raise ValueError("未知执行能力。")

    async def close(self):
        await asyncio.gather(*(self.close_process(id) for id in list(self.processes)), return_exceptions=True)


async def worker_loop(directory):
    capabilities = sorted(CAPABILITIES if os.name == "nt" else CAPABILITIES - {"audio", "computer_specs"})
    platform = "windows" if os.name == "nt" else "posix"
    executor = LocalExecutor()
    session = uuid4().hex
    descriptor = None
    active = {}
    receipts = {}
    registered = False
    last_contact = monotonic()
    async with httpx.AsyncClient(trust_env=False, timeout=4) as http:
        async def post(action, data):
            response = await http.post(endpoint(descriptor)+"/v1/worker/"+action,
                                       headers=auth(descriptor, "worker"), json={"session":session, **data})
            response.raise_for_status()
            return response.json()

        async def execute(job):
            try:
                value = await executor.execute(job["operation"], job["args"])
                return {"ok": True, "value": value}
            except asyncio.CancelledError:
                return {"ok": False, "cancelled": True, "error": "CancelledError"}
            except Exception as exc:
                # Preserve typed filesystem and command errors, not arbitrary
                # traceback, environment variables or subprocess arguments.
                error = {"ok": False, "error": type(exc).__name__}
                for key in ("stdout", "stderr", "limit"):
                    if hasattr(exc, key):
                        error[key] = getattr(exc, key)
                return error

        async def disconnect():
            nonlocal registered, session
            for task in active.values():
                task.cancel()
            await asyncio.gather(*active.values(), return_exceptions=True)
            active.clear()
            receipts.clear()
            await executor.close()
            registered = False
            session = uuid4().hex

        try:
            while not (directory / "worker.stop").exists():
                latest = read_descriptor(directory)
                if not latest or not descriptor or latest["epoch"] != descriptor["epoch"]:
                    if descriptor:
                        await disconnect()
                    descriptor = latest
                    if not descriptor:
                        await asyncio.sleep(.25)
                        continue
                try:
                    if not registered:
                        await post("register", {"platform":platform, "capabilities":capabilities})
                        registered = True
                    for id, task in list(active.items()):
                        if task.done():
                            receipts[id] = ({"ok":False,"cancelled":True,"error":"CancelledError"}
                                            if task.cancelled() else task.result())
                            del active[id]
                    for id, result in list(receipts.items()):
                        await post("finish", {"id":id, "result":result})
                        del receipts[id]
                    poll = await post("poll", {"capacity":max(0, 8-len(active))})
                    last_contact = monotonic()
                    for id in poll["cancel"]:
                        if id in active:
                            active[id].cancel()
                    if poll["stop"]:
                        break
                    for job in poll["jobs"]:
                        if job["id"] not in active and job["id"] not in receipts:
                            active[job["id"]] = asyncio.create_task(execute(job))
                    await asyncio.sleep(.08 if active else .15)
                except (httpx.HTTPError, ValueError, KeyError):
                    if monotonic() - last_contact > 6:
                        await disconnect()
                    await asyncio.sleep(.4)
        finally:
            if descriptor and registered:
                for task in active.values():
                    task.cancel()
                for id, task in active.items():
                    try:
                        await post("finish", {"id":id, "result":await task})
                    except (httpx.HTTPError, asyncio.CancelledError):
                        pass
                try:
                    await post("unregister", {})
                except httpx.HTTPError:
                    pass
            await disconnect()


def run_worker(data):
    directory = runtime_directory(data)
    with exclusive_role(directory, "worker") as acquired:
        if acquired:
            (directory / "worker.stop").unlink(missing_ok=True)
            asyncio.run(worker_loop(directory))
