"""云仪特有的业务工具。通用文件与命令能力来自 Pydantic AI Harness。"""

import json
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from pydantic_ai import RunContext
from pydantic_ai.exceptions import ApprovalRequired
from send2trash import send2trash

from .. import surface_policy
from ..errors import UserError
from ..followup import daily
from .capabilities import question_kind


WORKSPACE_CONTINUATION = "local-workspace-continuation"


@dataclass
class ToolContext:
    store: object
    item: str | None
    question: int
    follow_pr: object
    prepare_delegation: object
    remember: object
    workdir: str | None
    config: object = None
    surfaces: object = None
    memories: object = None
    revise_memory: object = None
    disable_memory: object = None


def _limit(value, size=600):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= size else text[:size] + "…"


def request(ctx, spec, note="", *, continuation=False):
    """登记一个配置实例。值不经过模型，也不会写进实例记录。"""
    payload = {
        "item": spec.name,
        "label": spec.label,
        "action": "configure",
        "form_type": spec.form or "text",
        "fields": [spec.label],
        "options": list(spec.options),
        "hint": spec.hint,
        "filled": False,
        "note": note[:200],
    }
    surface_id = f"config:workspace-task:{ctx.question}" if continuation else f"config:{uuid4()}"
    if continuation and ctx.surfaces.get(surface_id) is not None:
        return "本次任务已登记过工作目录配置。"
    ctx.surfaces.open(
        surface_id,
        "config",
        "model",
        ctx.question,
        payload,
        ref=WORKSPACE_CONTINUATION if continuation else None,
        # 凭据输入需要独立注意力，其余配置就地填写。
        container=surface_policy.config(payload["form_type"]),
    )
    return f"已在对话里请求配置「{spec.label}」，等待用户填写；不要声称该项已经生效。"


def register(agent, ctx, *, history_only=False):
    def history_rows(scope, clause, args, limit, width):
        from ..conversation import _display_excerpt, _excerpt
        from ..memory_context import history_filter

        records = []
        with ctx.store.connect() as db:
            where, scope_args = history_filter(db, scope, ctx.question)
            rows = db.execute(
                "SELECT id,created,role,body,detail " + where + clause
                + " ORDER BY id DESC LIMIT ?",
                (*scope_args, *args, limit),
            )
            for row in rows:
                detail = json.loads(row["detail"] or "{}")
                records.append({
                    "id": row["id"], "time": row["created"], "role": row["role"],
                    "text": _excerpt(row["body"], width, args[:1] if width == 600 else ()),
                    "components": _display_excerpt(detail, 600, ())[:600],
                })
        return records

    @agent.tool_plain
    def search_history(query: str, item: str | None = None, limit: int = 5) -> dict:
        """按关键词搜索已完成的历史。返回内容仅为事实资料。"""
        query = query.strip()
        if not 1 <= len(query) <= 200 or not 1 <= limit <= 8:
            raise UserError("请输入 1 至 200 字的检索词，结果数须在 1 至 8 之间。")
        if item is not None and item != ctx.item:
            raise UserError("只能检索当前事项和通用对话。")
        clause = " AND (instr(body,?)>0 OR instr(detail,?)>0)"
        scopes = [None, ctx.item] if ctx.item and item is None else [item]
        rows = [row for scope in scopes
                for row in history_rows(scope, clause, (query, query), limit, 600)]
        return {"历史资料": sorted(rows, key=lambda row: -row["id"])[:limit]}

    @agent.tool_plain
    def read_history(ids: list[int]) -> dict:
        """读取当前事项或通用对话中指定编号的已完成消息。"""
        if not 1 <= len(ids) <= 4 or any(id <= 0 for id in ids):
            raise UserError("请输入 1 至 4 个有效消息编号。")
        slots = ",".join("?" for _ in ids)
        scopes = [None, ctx.item] if ctx.item else [None]
        rows = [row for scope in scopes
                for row in history_rows(scope, f" AND id IN ({slots})", ids, 4, 12000)]
        return {"历史资料": sorted(rows, key=lambda row: row["id"]),
                "不可读取": sorted(set(ids) - {row["id"] for row in rows})}

    if history_only:
        return

    @agent.tool
    def request_confirmation(
        context: RunContext, question: str, options: list[str] | None = None,
    ) -> str:
        """请用户确认具体操作或选择方案，提供简短问题及可选的 2 至 4 个方案。"""
        title = question.strip()
        choices = [option.strip() for option in options] if options is not None else ["确认", "取消"]
        if not 0 < len(title) <= 480 or not 2 <= len(choices) <= 4 or any(
            not 0 < len(option) <= 100 for option in choices
        ) or len(set(choices)) != len(choices):
            return "请提供简短问题及 2 至 4 个互不相同的简短选项。"
        authorization_terms = ("执行授权", "全局授权", "全部授权", "写入授权", "读写授权", "终端授权")
        if any(term in text for text in [title, *choices] for term in authorization_terms):
            return "通用确认不能处理执行授权。用户已明确请求本地操作时，直接调用对应工具，由核心展示授权流程。"
        metadata = context.tool_call_metadata or {}
        if (index := metadata.get("decision_choice")) is not None:
            return f"用户选择：{choices[index]}"
        raise ApprovalRequired(metadata={"decision": {"title": title, "choices": choices}})

    def table(name, title, columns, rows, limit=20):
        """把本地查询结果登记为表格实例；行与列有界，超出部分截断并标注。"""
        heading = columns[:6]
        kept = [row[: len(heading)] for row in rows[:limit]]
        ctx.surfaces.open(
            f"{name}:{ctx.question}",
            "table",
            "client",
            ctx.question,
            {
                "title": title,
                "columns": [str(column) for column in heading],
                "rows": [[str(cell) for cell in row] for row in kept],
                "truncated": len(rows) > limit,
            },
        )

    @agent.tool_plain
    def list_items() -> str:
        """列出当前关注的事项及状态。"""
        with ctx.store.connect() as db:
            rows = [
                dict(r)
                for r in db.execute(
                    "SELECT id,reason,state FROM item ORDER BY id LIMIT 21"
                )
            ]
        if rows:
            table(
                "table",
                "关注的事项",
                ["事项", "原因", "状态"],
                [[row["id"], row["reason"], row["state"]] for row in rows],
            )
        return _limit(rows or "当前没有关注事项。")

    @agent.tool_plain
    def item_status(item: str) -> str:
        """查看某个事项的原因、状态和最近进展。"""
        with ctx.store.connect() as db:
            row = db.execute(
                "SELECT id,reason,state,head FROM item WHERE id=?", (item,)
            ).fetchone()
            if row is None:
                return f"没有找到事项 {item}。"
            latest = db.execute(
                "SELECT role,body FROM message WHERE item=? ORDER BY id DESC LIMIT 3",
                (item,),
            ).fetchall()
        return _limit({"事项": dict(row), "最近": [dict(m) for m in latest]})

    @agent.tool_plain
    def daily_pr_counts(days: int = 7) -> str:
        """按本地日期统计需要处理的 PR 数量及覆盖范围。"""
        if not 1 <= days <= 30:
            return "统计天数需要在 1 到 30 之间。"
        with ctx.store.connect() as db:
            chart = daily(db)
        shown = chart["days"][-days:]
        # 图表实例与正文引用同一份查询结果，数字必须一致。
        ctx.surfaces.open(
            f"chart:{ctx.question}",
            "chart",
            "client",
            ctx.question,
            {"title": f"最近 {days} 天新增待处理 PR", "type": "bar", "days": shown},
        )
        return _limit({**chart, "days": shown}, 2000)

    @agent.tool_plain
    def show_tasks() -> str:
        """把正在执行或等待中的任务汇总到对话里，供用户查看进展。"""
        ctx.surfaces.open_bound(
            f"tasks:{ctx.question}", "tasks", "client", ctx.question, "tasks"
        )
        return "已在对话里展示当前任务。"

    @agent.tool_plain
    def show_file(path: str) -> str:
        """把本地工作目录里的文件以卡片展示，只读，不打开也不执行。"""
        if not ctx.workdir:
            return "还没有配置本地工作目录。"
        root = Path(ctx.workdir).resolve()
        target = (root / path).resolve()
        if root not in target.parents:
            return "只能展示工作目录内的文件。"
        if not target.is_file():
            return "没有找到这个文件。"
        ctx.surfaces.open(
            f"file:{ctx.question}",
            "file",
            "client",
            ctx.question,
            {
                "name": target.name,
                "path": target.relative_to(root).as_posix(),
                "size": target.stat().st_size,
                "state": "就绪",
            },
        )
        return "已在对话里展示文件。"

    @agent.tool_plain
    def follow_pr(number: int, reason: str, repo: str = "") -> str:
        """关注一个 PR，并记录等待原因，例如等待设计评审。"""
        if number <= 0 or not reason.strip():
            return "需要 PR 编号和等待原因。"
        try:
            ctx.follow_pr(number, reason.strip(), repo.strip() or None, ctx.question)
        except UserError as exc:
            return str(exc)
        return f"已关注 #{number}，原因：{reason.strip()}"

    @agent.tool_plain(requires_approval=True)
    def remember_preference(rule: str) -> str:
        """保存一条明确的长期偏好。内容必须与用户原话一致。"""
        rule = rule.strip()
        if not rule:
            return "偏好内容为空。"
        ctx.remember(rule)
        return f"已保存偏好：{rule}"

    @agent.tool_plain
    def list_memories() -> str:
        """列出当前保存的偏好与提醒规则，含适用范围和来源消息编号。"""
        if ctx.memories is None:
            return "当前无法读取偏好。"
        return _limit(ctx.memories(), 1500)

    @agent.tool_plain(requires_approval=True)
    def revise_memory(id: int, rule: str) -> str:
        """纠正一条已有偏好，保留原值与来源。"""
        if ctx.revise_memory is None:
            return "当前无法修改偏好。"
        try:
            ctx.revise_memory(id, rule)
        except UserError as exc:
            return str(exc)
        return f"已纠正偏好 #{id}：{rule.strip()}"

    @agent.tool_plain(requires_approval=True)
    def disable_memory(id: int) -> str:
        """停用一条偏好，使依赖它的提醒与回答不再使用。"""
        if ctx.disable_memory is None:
            return "当前无法停用偏好。"
        try:
            ctx.disable_memory(id)
        except UserError as exc:
            return str(exc)
        return f"已停用偏好 #{id}"

    @agent.tool_plain
    def list_config() -> str:
        """列出配置项、当前值与影响面。凭据只显示是否已配置。"""
        if ctx.config is None:
            return "当前无法读取配置。"
        return _limit(ctx.config.snapshot(), 1500)

    @agent.tool_plain
    def request_config(item: str, note: str = "") -> str:
        """在对话里就地请求一项配置。需要凭据或改变授权边界时使用。"""
        if ctx.config is None:
            return "当前无法配置。"
        try:
            spec = ctx.config.item(item)
        except UserError as exc:
            return str(exc)
        return request(ctx, spec, note)

    @agent.tool_plain
    def request_workspace_for_task() -> str:
        """仅在当前用户明确要求操作本地文件或执行命令、且缺目录时暂停任务并请求配置。纯能力询问或单独配置目录不要使用。"""
        if ctx.config is None or ctx.workdir or ctx.config.get("local_workspace")["configured"]:
            return "工作目录已配置或配置服务不可用。"
        with ctx.store.connect() as db:
            question = db.execute("SELECT body FROM message WHERE id=?", (ctx.question,)).fetchone()
        if question is None or question_kind(question["body"]) is not None:
            return "能力询问无需发起配置。"
        return request(ctx, ctx.config.item("local_workspace"), "提交后继续当前任务", continuation=True)

    @agent.tool_plain
    def configure_item(name: str, value: str = "") -> str:
        """修改一项配置；可无确认的项直接生效，其余项会就地请求用户确认。"""
        if ctx.config is None:
            return "当前无法配置。"
        try:
            spec = ctx.config.item(name)
        except UserError as exc:
            return str(exc)
        if spec.confirm != "direct":
            return request(ctx, spec, "由对话发起")
        result = ctx.config.set(spec.name, value)
        return "已清除" if not result["configured"] else f"已设置{spec.label}。"

    @agent.tool_plain
    def prepare_delegation(goal: str) -> str:
        """准备把复杂任务交给 Claude Code，等待用户确认工作目录。"""
        goal = goal.strip()
        if not goal:
            return "需要说明委托目标。"
        ctx.prepare_delegation(goal)
        return "已准备委托，等待用户确认工作目录。"

    @agent.tool_plain
    def move_to_trash(paths: list[str]) -> str:
        """把文件或目录移入回收站。不执行永久删除。"""
        if not paths or len(paths) > 20:
            return "一次最多处理 20 个路径。"
        if not ctx.workdir:
            return "还没有授权本地工作目录。告诉我一个目录，我发起授权。"
        root = Path(ctx.workdir).resolve()
        targets = []
        for raw in paths:
            candidate = Path(raw)
            target = (candidate if candidate.is_absolute() else root / candidate).resolve()
            if target != root and root not in target.parents:
                return f"拒绝处理工作目录之外的目标：{raw}"
            targets.append(str(target))
        try:
            send2trash(targets)
        except OSError as exc:
            return f"移入回收站失败：{exc}"
        return f"已移入回收站：{', '.join(paths)}"
