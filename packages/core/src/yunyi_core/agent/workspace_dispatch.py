"""工具调用时绑定已选择的工作目录与执行后端。"""
from dataclasses import dataclass, replace
from pathlib import Path

from pydantic_ai import ModelRetry
from pydantic_ai.capabilities import WindowsWorkspace
from pydantic_ai.toolsets import WrapperToolset
from pydantic_ai.workspaces import Workspace
from pydantic_ai_harness import FileSystem, Shell

from .workspaces import resolve_workspace


@dataclass
class WorkspaceToolset(WrapperToolset):
    dispatch: object
    file_paths: bool = False

    async def call_tool(self, name, tool_args, ctx, tool):
        # SDK capability hooks run in a context copy; pass the bound backend into
        # the actual SDK executor explicitly, rather than mutating that copy.
        backend = self.dispatch.backend
        if backend is None:
            raise ModelRetry("未能确认本地工具范围。")
        if self.file_paths:
            backend = await self.dispatch.file_workspace(ctx, tool_args.get("path"))
        return await super().call_tool(name, tool_args, replace(ctx, workspace=backend), tool)


class WorkspaceDispatch:
    """Bind selected local scope at the local tool boundary, never in online/chat startup."""

    def __init__(self, context, body, default, *, selected=None, write_tools=False):
        self.context = context
        self.body = body
        self.default = default
        self.selected = selected
        self.write_tools = write_tools
        self.backend = None
        self.file_drives = {}
        self.blocked = ""

    def bind(self, ctx):
        context = self.context
        if self.selected is None:
            self.selected = resolve_workspace(
                context.store, self.body, default=self.default, item=context.item, question=context.question,
            )
            if self.selected.clarification:
                self.blocked = self.selected.clarification
            else:
                context.workdir = self.selected.path
                with context.store.connect() as db:
                    db.execute("UPDATE agent_run SET workdir=? WHERE id=?", (self.selected.path, context.run))
                    if self.selected.read_only:
                        db.execute(
                            """UPDATE message SET detail=json_set(COALESCE(detail,'{}'),'$.workspace_read_target',?)
                               WHERE id=?""", (self.selected.read_target, context.question),
                        )
        if self.blocked:
            raise ModelRetry(self.blocked)
        if self.backend is None:
            root = self.selected.path or str(Path.home())
            if self.context.worker_broker is not None:
                from ..remote_execution import remote_workspace
                self.backend = remote_workspace(self.context.worker_broker, root, self.selected.read_only or not self.write_tools)
            else:
                backend = WindowsWorkspace(root, read_only=self.selected.read_only or not self.write_tools)
                self.backend = Workspace(backend.get_workspace(ctx, ref=None))
        ctx.workspace = self.backend
        return self.selected

    async def file_workspace(self, ctx, path):
        # FileSystem's "/" is a single drive root on Windows. Route an explicit
        # absolute path on another drive to that drive's SDK workspace only.
        # Keep task context, shell cwd and the normal capability check separate.
        if not isinstance(path, str) or self.backend.platform != "windows":
            return self.backend
        paths = self.backend.paths
        drive, rest = paths.splitdrive(path)
        working_drive = paths.splitdrive(await self.backend.working_dir())[0]
        if not drive or not self.backend.paths.isabs(path) or paths.normcase(drive) == paths.normcase(working_drive):
            return self.backend
        if not rest.startswith(("\\", "/")):
            return self.backend
        if self.selected.read_only:
            raise ModelRetry("本轮只读范围不能切换到其他驱动器。")
        key = paths.normcase(drive)
        if key not in self.file_drives:
            if self.context.worker_broker is not None:
                from ..remote_execution import remote_workspace
                self.file_drives[key] = remote_workspace(self.context.worker_broker, drive + paths.sep, not self.write_tools)
            else:
                provider = WindowsWorkspace(drive + paths.sep, read_only=not self.write_tools)
                self.file_drives[key] = Workspace(provider.get_workspace(ctx, ref=None))
        return self.file_drives[key]


@dataclass
class ScopedFileSystem(FileSystem):
    dispatch: WorkspaceDispatch | None = None

    def get_toolset(self):
        toolset = super().get_toolset()
        return WorkspaceToolset(toolset, self.dispatch, file_paths=True) if self.dispatch else toolset


@dataclass
class ScopedShell(Shell):
    dispatch: WorkspaceDispatch | None = None

    def get_toolset(self):
        toolset = self.raw_toolset()
        return WorkspaceToolset(toolset, self.dispatch) if self.dispatch else toolset

    def raw_toolset(self):
        return super().get_toolset()
