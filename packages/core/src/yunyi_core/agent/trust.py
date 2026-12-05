"""在 SDK 的工具执行关口检查云仪的全局授权。"""

import asyncio
import logging
import re
import hashlib
import json
from pathlib import Path

from pydantic_ai.capabilities import AbstractCapability
from pydantic_ai.exceptions import ApprovalRequired, ModelRetry

from ..errors import UserError
from ..storage import setting
from .workspaces import local_path_without_aliases

_FILE_TOOLS = frozenset({
    "read_file", "write_file", "edit_file", "list_directory", "search_files",
    "find_files", "create_directory", "file_info", "list_files", "grep",
    "show_file", "share_resource", "move_to_trash",
})
_DELIVERY_TOOLS = frozenset({"download_file", "export_resource", "redeliver_last"})
_TERMINAL_TOOLS = frozenset({"run_command", "start_command", "check_command", "stop_command", "shell", "read_computer_specs", "control_output_audio"})
_WORKSPACE_TOOLS = _FILE_TOOLS | (_TERMINAL_TOOLS - {"read_computer_specs", "control_output_audio"})


_READ_ONLY_BLOCKS = (
    _TERMINAL_TOOLS - {"read_computer_specs"}
    | _DELIVERY_TOOLS
    | {"write_file", "edit_file", "create_directory", "move_to_trash",
       "write_background_script", "save_background_task", "manage_background_task", "prepare_delegation"}
)
_SINGLE_FILE_TOOLS = {"read_file", "file_info", "show_file"}

RULES_SETTING = "required_decisions"
TRASH_OPERATION = "move_to_trash"


def decision_fingerprint(name, workdir, args):
    data = json.dumps([name, workdir, args], ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


class ToolTrust(AbstractCapability):
    def __init__(self, trust, run, workdir, configured_workspace, shell=None, *, read_only=False,
                 read_target="", workspace_dispatch=None):
        super().__init__()
        self.trust = trust
        self.run = run
        self.workdir = workdir
        self.configured_workspace = configured_workspace
        self.default_workspace = configured_workspace()
        self.shell = shell
        self.read_only = read_only
        self.initial_read_only = read_only
        self.read_target = read_target
        self.workspace_dispatch = workspace_dispatch

    async def wrap_tool_execute(self, ctx, *, call, tool_def, args, handler):
        name = call.tool_name
        if name in _WORKSPACE_TOOLS and self.workspace_dispatch is not None:
            location = args.get("path") if isinstance(args, dict) else None
            if isinstance(location, str) and re.match(r"(?i)^(?:https?|ftp)://", location.strip()):
                raise ModelRetry("这是网页链接，不是本地文件，请用网页读取工具。")
            scope = self.workspace_dispatch.bind(ctx)
            self.workdir = scope.path
            self.read_only = self.initial_read_only or scope.read_only
            self.read_target = scope.read_target
        if self.read_only:
            if name in _READ_ONLY_BLOCKS:
                raise ModelRetry("本轮只读分析，请用文件读取工具，不执行命令或修改文件。")
            if name in _FILE_TOOLS:
                root = Path(self.workdir or Path.home()).resolve()
                if self.workdir and local_path_without_aliases(root) != root:
                    raise ModelRetry("指定的项目目录已变更，无法安全读取。")
                if self.read_target:
                    candidate = args.get("path") if name in _SINGLE_FILE_TOOLS and isinstance(args, dict) else None
                    if not isinstance(candidate, str) or local_path_without_aliases(root / candidate) != Path(self.read_target):
                        raise ModelRetry("本轮只能读取用户明确指定的文件，不读取同目录的其它文件。")
        if name in _FILE_TOOLS or name in _DELIVERY_TOOLS:
            capability = "files"
        elif name in {"write_background_script", "save_background_task", "manage_background_task"}:
            capability = "background"
        elif name in _TERMINAL_TOOLS:
            capability = "terminal"
        else:
            return await handler(args)

        needs_trust = not self.trust.permits(capability)
        if name == TRASH_OPERATION:
            with self.trust.store.connect() as db:
                required = name in setting(db, RULES_SETTING, [])
            fingerprint = decision_fingerprint(name, self.workdir, args)
            if required and (ctx.tool_call_metadata or {}).get("decision_fingerprint") != fingerprint:
                raise ApprovalRequired(metadata={
                    "execution_trust": needs_trust,
                    "decision": {
                        "title": "确认将文件移入回收站",
                        "choices": ["确认移入回收站", "取消此操作"],
                        "fingerprint": fingerprint,
                    },
                })
        if needs_trust and not ctx.tool_call_approved:
            raise ApprovalRequired(metadata={"execution_trust": True})

        loop = asyncio.get_running_loop()
        task = None
        background = name == "start_command"
        stopped = asyncio.Event()

        async def invoke(operation, revision):
            if not self.trust.still_permits(capability, revision):
                raise ModelRetry("全局授权已撤回，当前操作已停止。")
            if name in _WORKSPACE_TOOLS and self.default_workspace != self.configured_workspace():
                raise ModelRetry("工作目录已变更，请重新发起任务。")
            if name in _WORKSPACE_TOOLS and self.workdir:
                root = Path(self.workdir)
                if local_path_without_aliases(root) != root:
                    raise ModelRetry("指定的项目目录已变更，无法继续访问。")
            output = await handler(args)
            if background:
                match = re.search(r"\nID: ([\w-]+)$", output) if isinstance(output, str) else None
                if match:
                    asyncio.create_task(self._watch_command(ctx, operation, match[1], stopped))
                    return output, True
            return output, False

        def dispatch(operation):
            nonlocal task
            revision = self.trust.snapshot()["revision"]
            task = loop.create_task(invoke(operation, revision))
            return task

        def cancel():
            loop.call_soon_threadsafe(stopped.set if background else task.cancel)

        try:
            operation, task = self.trust.start(capability, dispatch, cancel, task=self.run)
        except UserError as exc:
            raise ModelRetry("全局授权已撤回，当前操作已停止。") from exc
        try:
            output, tracking = await (asyncio.shield(task) if background else task)
        except asyncio.CancelledError:
            if background:
                stopped.set()
                task.add_done_callback(lambda launch: self._settle_cancelled_launch(operation, launch))
            else:
                self.trust.finish(operation, "待核实")
            raise
        except Exception:
            self.trust.finish(operation, "失败")
            raise
        if not tracking:
            self.trust.finish(operation, "完成")
        return output

    def _settle_cancelled_launch(self, operation, launch):
        if launch.cancelled() or launch.exception() or not launch.result()[1]:
            self.trust.finish(operation, "待核实")

    async def _watch_command(self, ctx, operation, command_id, stopped):
        toolset = self.shell.raw_toolset() if self.workspace_dispatch else self.shell.get_toolset()
        result = "待核实"
        try:
            while not stopped.is_set():
                try:
                    await asyncio.wait_for(stopped.wait(), timeout=2)
                    break
                except TimeoutError:
                    status = await toolset.check_command(ctx, command_id)
                    if "[status: running]" not in status:
                        if "[status: finished]" in status:
                            result = "完成"
                        return
            outcome = await toolset.stop_command(ctx, command_id)
            if "[stopped]" in outcome:
                result = "已停止"
        except Exception as exc:
            logging.getLogger(__name__).warning("无法核对终端任务状态 (%s)", type(exc).__name__)
        finally:
            self.trust.finish(operation, result)
