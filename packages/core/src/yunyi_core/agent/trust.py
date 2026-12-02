"""在 SDK 的工具执行关口检查云仪的全局授权。"""

import asyncio
import hashlib
import json

from pydantic_ai.capabilities import AbstractCapability
from pydantic_ai.exceptions import ApprovalRequired, ModelRetry

from ..errors import UserError
from ..storage import setting

_FILE_TOOLS = frozenset({
    "read_file", "write_file", "edit_file", "list_directory", "search_files",
    "find_files", "create_directory", "file_info", "list_files", "grep",
    "show_file", "move_to_trash",
})
_TERMINAL_TOOLS = frozenset({"run_command", "start_command", "check_command", "stop_command", "shell"})


RULES_SETTING = "required_decisions"
TRASH_OPERATION = "move_to_trash"


def decision_fingerprint(name, workdir, args):
    data = json.dumps([name, workdir, args], ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


class ToolTrust(AbstractCapability):
    def __init__(self, trust, run, workdir, configured_workspace):
        super().__init__()
        self.trust = trust
        self.run = run
        self.workdir = workdir
        self.configured_workspace = configured_workspace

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

        async def invoke(revision):
            if not self.trust.still_permits(capability, revision):
                raise ModelRetry("全局授权已撤回，当前操作已停止。")
            if capability in {"files", "terminal"} and self.workdir != self.configured_workspace():
                raise ModelRetry("工作目录已变更，请重新发起任务。")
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
