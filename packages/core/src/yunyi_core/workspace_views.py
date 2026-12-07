"""Closed set of user-requested, read-only workspace views."""

import re
from typing import Literal

from pydantic_ai import ModelRetry

WorkspaceView = Literal["tasks", "history", "sources"]

_TARGETS = {
    "tasks": r"后台|进度|任务|哪些.{0,8}在跑|哪些.{0,8}还没做完",
    "history": r"历史|旧记录|之前.{0,8}记录",
    "sources": r"原始数据|原始依据|证据|来源材料|源数据",
}


def register_workspace_view(agent, context, request):
    """Grant only display operations supported by this turn's explicit request."""
    if (not re.search(r"打开|展示|调出|看[看一下]|给我看|显示|找出来", request)
            or re.search(r"不要|不用|别|不必|举例|假设|是什么|怎么做|[「“`]", request)):
        return
    allowed = {name for name, pattern in _TARGETS.items() if re.search(pattern, request)}
    if not allowed:
        return

    @agent.tool_plain
    def present_workspace(view: WorkspaceView) -> str:
        """仅当用户明确要求打开界面时调用。tasks=任务概览，history=历史记录，sources=当前工作台的原始数据或依据。不能传路径、项目编号、权限或改动数据。"""
        if view not in allowed:
            raise ModelRetry("这不是本轮用户明确请求的界面。请选择对应界面，或直接回复。")
        context.workspace_view = view
        return "已提交只读展示请求，由前端核对当前现场后决定是否展示；不要声称操作已经完成。"
