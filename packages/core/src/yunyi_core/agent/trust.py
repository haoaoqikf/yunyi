"""在 SDK 的工具执行关口检查云仪的全局授权。"""

import asyncio

from pydantic_ai.capabilities import AbstractCapability
from pydantic_ai.exceptions import ApprovalRequired, ModelRetry

from ..errors import UserError

_FILE_TOOLS = frozenset({
    "read_file", "write_file", "edit_file", "list_directory", "search_files",
    "find_files", "create_directory", "file_info", "list_files", "grep",
    "show_file", "move_to_trash",
})
_TERMINAL_TOOLS = frozenset({"run_command", "start_command", "check_command", "stop_command", "shell"})


class ToolTrust(AbstractCapability):
    def __init__(self, trust, run):
        super().__init__()
        self.trust = trust
        self.run = run

    async def wrap_tool_execute(self, ctx, *, call, tool_def, args, handler):
        name = call.tool_name
        if name in _FILE_TOOLS:
            capability = "files"
        elif name == "follow_pr":
            capability = "github"
        elif name in _TERMINAL_TOOLS:
            capability = "terminal"
        else:
            return await handler(args)

        if not self.trust.permits(capability) and not ctx.tool_call_approved:
            raise ApprovalRequired(metadata={"execution_trust": True})

        loop = asyncio.get_running_loop()
        task = None

        async def invoke(revision):
            if not self.trust.still_permits(capability, revision):
                raise ModelRetry("全局授权已撤回，当前操作已停止。")
            return await handler(args)

        def dispatch(_):
            nonlocal task
            revision = self.trust.snapshot()["revision"]
            task = loop.create_task(invoke(revision))
            return task

        def cancel():
            loop.call_soon_threadsafe(task.cancel)

        try:
            operation, task = self.trust.start(capability, dispatch, cancel, task=self.run)
        except UserError as exc:
            raise ModelRetry("全局授权已撤回，当前操作已停止。") from exc
        result = "待核实"
        try:
            output = await task
            result = "完成"
            return output
        finally:
            self.trust.finish(operation, result)
