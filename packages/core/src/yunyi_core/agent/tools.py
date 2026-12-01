"""云仪特有的业务工具。通用文件与命令能力来自 Pydantic AI Harness。"""

import json
from dataclasses import dataclass
from pathlib import Path

from send2trash import send2trash

from ..errors import UserError
from ..followup import daily


@dataclass
class ToolContext:
    store: object
    item: str | None
    question: int
    follow_pr: object
    prepare_delegation: object
    remember: object
    workdir: str | None


def _limit(value, size=600):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= size else text[:size] + "…"


def register(agent, ctx):
    @agent.tool_plain
    def list_items() -> str:
        """列出当前关注的事项及状态。"""
        with ctx.store.connect() as db:
            rows = [
                dict(r)
                for r in db.execute(
                    "SELECT id,reason,state FROM item ORDER BY id LIMIT 20"
                )
            ]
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
        return _limit({**chart, "days": chart["days"][-days:]}, 2000)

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
    def prepare_delegation(goal: str) -> str:
        """准备把复杂任务交给 Claude Code，等待用户确认工作目录。"""
        goal = goal.strip()
        if not goal:
            return "需要说明委托目标。"
        ctx.prepare_delegation(goal)
        return "已准备委托，等待用户确认工作目录。"

    @agent.tool_plain(requires_approval=True)
    def move_to_trash(paths: list[str]) -> str:
        """把文件或目录移入回收站。不执行永久删除。"""
        if not paths or len(paths) > 20:
            return "一次最多处理 20 个路径。"
        if not ctx.workdir:
            return "请先在设置中选择本地工作目录。"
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
