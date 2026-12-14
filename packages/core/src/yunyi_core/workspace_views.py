"""Closed set of user-requested, read-only workspace views."""

import json
import re
from typing import Literal

from pydantic_ai import ModelRetry

WorkspaceView = Literal["tasks", "history", "sources"]

_TARGETS = {
    "tasks": r"后台|进度|任务|哪些.{0,8}在跑|哪些.{0,8}还没做完",
    "history": r"历史|旧记录|之前.{0,8}记录",
}


def _current_evidence(store, question):
    with store.connect() as db:
        row = db.execute("SELECT detail FROM message WHERE id=?", (question,)).fetchone()
        if not row:
            return False
        scope = json.loads(row["detail"] or "{}").get("workspace")
        if not isinstance(scope, dict):
            return False
        if scope.get("kind") == "structured":
            query = "SELECT 1 FROM supply_analysis WHERE id=? AND version=?"
        elif scope.get("kind") == "analysis":
            query = "SELECT 1 FROM data_workbench WHERE id=? AND version=?"
        else:
            return False
        return db.execute(query, (scope.get("id"), scope.get("version"))).fetchone() is not None


def register_workspace_view(agent, context, request, store):
    """Read-only presentation; the model may never select an arbitrary task or path."""
    allowed = set()
    if (re.search(r"打开|展示|调出|看[看一下]|给我看|显示|找出来", request)
            and not re.search(r"不要|不用|别|不必|举例|假设|是什么|怎么做|[「“`]", request)):
        allowed.update(name for name, pattern in _TARGETS.items() if re.search(pattern, request))
    if _current_evidence(store, context.question):
        allowed.add("sources")
    if not allowed:
        return

    @agent.tool_plain
    def present_workspace(view: WorkspaceView) -> str:
        """仅在用户确实想让当前现场展示这些内容时调用，不为普通解释切屏。
        sources=查看当前数据的出处、原始记录或核对证据，按用户语义判断，不要求固定说法；
        tasks=任务概览；history=历史记录。不能传入路径、项目、权限或改动数据。
        """
        if view not in allowed or (view == "sources" and not _current_evidence(store, context.question)):
            raise ModelRetry("该界面不在当前可用范围，请直接回答，不要声明界面已打开。")
        context.workspace_view = view
        return "已提交只读展示请求，由前端核对当前现场后决定是否展示；不要声称操作已经完成。"
