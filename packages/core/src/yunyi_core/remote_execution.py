"""Adapters bind the existing trusted SDK tools to the registered Worker."""
import asyncio
import base64
from contextlib import asynccontextmanager
import os
import subprocess

from pydantic_ai.workspaces import Workspace, ReadOnlyWorkspace
from pydantic_ai.workspaces.protocol import (FileEntry, CommandResult, WorkspaceRef,
    WorkspaceError, WorkspaceUnavailableError, WorkspaceTimeoutError, WorkspaceOutputLimitError)
from .errors import UserError

_FILESYSTEM_ERRORS = {"FileNotFoundError": FileNotFoundError, "IsADirectoryError": IsADirectoryError,
    "NotADirectoryError": NotADirectoryError, "PermissionError": PermissionError, "FileExistsError": FileExistsError,
    "OSError": OSError}


async def worker_call(broker, operation, args):
    try:
        result = await broker.execute(operation, args)
    except UserError as exc:
        raise WorkspaceUnavailableError(str(exc)) from exc
    if result["ok"]:
        return result.get("value")
    kind = result.get("error")
    reason = "执行节点未完成操作。" + (f"（{kind}）" if kind else "")
    if kind in _FILESYSTEM_ERRORS:
        raise _FILESYSTEM_ERRORS[kind](reason)
    if kind in ("WorkspaceTimeoutError", "TimeoutError"):
        raise WorkspaceTimeoutError(reason, stdout=result.get("stdout", ""), stderr=result.get("stderr", ""))
    if kind == "WorkspaceOutputLimitError":
        raise WorkspaceOutputLimitError(reason, limit=result.get("limit", 0),
                 stdout=result.get("stdout", ""), stderr=result.get("stderr", ""))
    raise WorkspaceError(reason)


class RemoteBackend:
    def __init__(self, broker, root, read_only=False):
        self.broker, self.root, self.read_only = broker, str(root), read_only
        self.workspace_platform = "windows" if os.name == "nt" else "posix"
        self.ref = WorkspaceRef(provider="yunyi-local-node", id=os.path.normpath(self.root))

    async def call(self, op, **args):
        return await worker_call(self.broker, "workspace."+op,
                                 {"root":self.root, "read_only":self.read_only, "args":args})

    async def working_dir(self):
        return await self.call("working_dir")
    async def read_bytes(self, path):
        return base64.b64decode(await self.call("read_bytes", path=path), validate=True)
    async def write_bytes(self, path, data):
        await self.call("write_bytes", path=path, data=base64.b64encode(data).decode())
    async def stat(self, path):
        return FileEntry(**await self.call("stat", path=path))
    async def list_dir(self, path):
        return [FileEntry(**entry) for entry in await self.call("list_dir", path=path)]
    async def make_dir(self, path):
        await self.call("make_dir", path=path)
    async def remove(self, path):
        await self.call("remove", path=path)
    async def exists(self, path):
        return await self.call("exists", path=path)
    async def realpath(self, path):
        return await self.call("realpath", path=path)
    async def run(self, command, *, shell=False, env=None, timeout=None):
        return await self.run_in_directory(command, cwd=None, shell=shell, env=env, timeout=timeout)
    async def run_in_directory(self, command, *, cwd, shell=False, env=None, timeout=None):
        return CommandResult(**await self.call("run", command=command, cwd=cwd, shell=shell,
                                               env=env, timeout=timeout))


def remote_workspace(broker, root, read_only):
    workspace = Workspace(RemoteBackend(broker, root, read_only))
    return ReadOnlyWorkspace(workspace) if read_only else workspace


class RemoteProcess:
    """Synchronous Popen-shaped adapter for the existing background scheduler."""
    def __init__(self, broker, argv, cwd, env):
        self.broker = broker
        self.returncode = None
        try:
            self.id = asyncio.run(worker_call(broker, "background_process.start",
                                       {"argv":argv, "cwd":str(cwd), "env":env}))["id"]
        except WorkspaceError as exc:
            raise UserError(str(exc)) from exc

    def call(self, op, **args):
        return asyncio.run(worker_call(self.broker, "background_process."+op, {"id":self.id, **args}))

    def poll(self):
        if self.returncode is None:
            self.returncode = self.call("poll")
        return self.returncode

    def communicate(self, timeout):
        try:
            result = self.call("communicate", timeout=timeout)
            self.returncode = result["returncode"]
            return base64.b64decode(result["stdout"], validate=True), None
        except WorkspaceTimeoutError as exc:
            raise subprocess.TimeoutExpired("worker", timeout) from exc
        except WorkspaceError as exc:
            raise OSError(str(exc)) from exc
        finally:
            try:
                self.kill_tree()
            except WorkspaceError:
                pass

    def kill_tree(self):
        self.call("close")
        if self.returncode is None:
            self.returncode = -1

    def kill(self):
        self.kill_tree()


class ACPWorkerTransport:
    def __init__(self, broker, id):
        self.broker, self.id = broker, id
        self.closed = False

    async def call(self, op, **args):
        return await worker_call(self.broker, "acp_process."+op, {"id":self.id, **args})

    async def send(self, message):
        if self.closed:
            raise ConnectionError("ACP 节点已断开。")
        await self.call("write", message=message)

    async def receive(self):
        if self.closed:
            return None
        try:
            return await self.call("read")
        except WorkspaceError:
            return None

    async def close(self):
        if not self.closed:
            self.closed = True
            try:
                await self.call("close")
            except WorkspaceError:
                pass

    async def wait(self):
        try:
            return await self.call("wait")
        except WorkspaceError:
            return -1


def acp_spawn(broker):
    @asynccontextmanager
    async def spawn(client, executable, *args, cwd=None, env=None, transport_kwargs=None):
        from acp import connect_to_agent
        result = await worker_call(broker, "acp_process.start",
            {"argv":[executable, *args], "cwd":str(cwd), "env":env})
        transport = ACPWorkerTransport(broker, result["id"])
        conn = connect_to_agent(client, transport, use_unstable_protocol=True)
        try:
            yield conn, transport
        finally:
            try:
                await conn.close()
            finally:
                await transport.close()
    return spawn
