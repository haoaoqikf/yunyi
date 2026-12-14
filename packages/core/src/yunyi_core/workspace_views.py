"""Closed set of user-requested, read-only workspace views."""

import json
import re
from typing import Literal, get_args

from pydantic_ai import ModelRetry

WorkspaceView = Literal["tasks", "history", "sources", "compare_results", "stack_results"]
WORKSPACE_VIEWS = frozenset(get_args(WorkspaceView))
LAYOUT_VIEWS = frozenset({"compare_results", "stack_results"})


def confirmed_layout_scope(store, question, view):
    if view not in LAYOUT_VIEWS or view not in _current_views(store, question):
        return None
    with store.connect() as db:
        row = db.execute("SELECT detail FROM message WHERE id=?", (question,)).fetchone()
    if row:
        return json.loads(row["detail"] or "{}").get("workspace")
    return None

_TARGETS = {
    "tasks": r"后台|进度|任务|哪些.{0,8}在跑|哪些.{0,8}还没做完",
    "history": r"历史|旧记录|之前.{0,8}记录",
}


def _current_views(store, question):
    with store.connect() as db:
        row = db.execute("SELECT detail FROM message WHERE id=?", (question,)).fetchone()
        if not row:
            return set()
        scope = json.loads(row["detail"] or "{}").get("workspace")
        if not isinstance(scope, dict):
            return set()
        params = (scope.get("id"), scope.get("version"))
        if scope.get("kind") == "structured":
            result = db.execute("""SELECT json_type(v.payload, '$.visual') AS visual,
                json_array_length(v.payload, '$.rows') AS row_count
                FROM supply_analysis a JOIN supply_analysis_version v
                ON a.id=v.id AND a.version=v.version WHERE a.id=? AND a.version=?""", params).fetchone()
            comparable = result and result["visual"] == "object" and result["row_count"]
        elif scope.get("kind") == "analysis":
            result = db.execute("SELECT 1 FROM data_workbench WHERE id=? AND version=?", params).fetchone()
            comparable = result
        else:
            return set()
        if not result:
            return set()
        return {"sources", *LAYOUT_VIEWS} if comparable else {"sources"}


def register_workspace_view(agent, context, request, store):
    """Read-only presentation; the model may never select an arbitrary task or path."""
    allowed = set()
    if (re.search(r"打开|展示|调出|看[看一下]|给我看|显示|找出来", request)
            and not re.search(r"不要|不用|别|不必|举例|假设|是什么|怎么做|[「“`]", request)):
        allowed.update(name for name, pattern in _TARGETS.items() if re.search(pattern, request))
    active_views = _current_views(store, context.question)
    allowed.update(active_views)
    if not allowed:
        return

    @agent.tool_plain
    def present_workspace(view: WorkspaceView) -> str:
        """仅在用户确实想让当前现场展示这些内容时调用，不为普通解释切屏。
        sources=查看当前数据的出处、原始记录或核对证据，按用户语义判断，不要求固定说法；
        compare_results=将当前已有的图和数据表并排；stack_results=同样两块改为上下阅读。
        这两种只是重排，不能新造图表或修改数值。tasks=任务概览；history=历史记录。
        不能传入路径、项目、权限或改动数据。
        """
        if view not in allowed or (view in active_views and view not in _current_views(store, context.question)):
            raise ModelRetry("该界面不在当前可用范围，请直接回答，不要声明界面已打开。")
        context.workspace_view = view
        return "已提交只读展示请求，由前端核对当前现场后决定是否展示；不要声称操作已经完成。"
