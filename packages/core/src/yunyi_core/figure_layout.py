"""Checked local display edits. Stable component indices/data never change."""

import re
from collections import Counter

from .errors import UserError

_NAME = r"[\w .·（）()—-]{1,72}?"
_MOVE = re.compile(rf"(?:把|将)?\s*(?P<figure>{_NAME})\s*(?:挪到|移到|放到|移至|挪至|放至)\s*(?P<anchor>{_NAME})(?:的)?(?:下面|下方|后面|之后|后边)")
_SIZE = re.compile(rf"(?:把|将)?\s*(?P<figure>{_NAME})\s*(?:调|变|放)?(?P<size>全宽(?:显示)?|放宽|放大|宽点|宽一点|宽一些|收窄|缩小|窄点|窄一点|窄一些|和正文同宽|恢复默认宽度)(?:一点|一些)?")
_FOCUS = re.compile(rf"(?:聚焦|突出|重点看)\s*(?P<figure>{_NAME})")
_SIZE_FIRST = re.compile(rf"(?P<size>放大|放宽|缩小|收窄)\s*(?P<figure>{_NAME})(?:一点|一些)?")
_OTHER = re.compile(r"然后|顺便|同时|并且|重新|再画|生成|导出|保存|搜索|计算|\n|[；;，,]")
_EXPAND_CURRENT = re.compile(r"(?:展开\s*(?:这张图(?:表|解)?|当前图|这幅图)|(?:把|将)\s*(?:这张图(?:表|解)?|当前图|这幅图)\s*展开)")
_THIS = {"图", "图表", "图解", "这张图", "当前图", "当前这张图", "它", "这张图表", "这张图解", "这幅图"}
_RESET = {"恢复图表布局", "重置图表布局", "还原图表布局"}


def figure_layout_intent(text):
    if not isinstance(text, str) or len(text) > 160:
        return None
    text = re.sub(r"^(?:请(?:帮我)?|帮我|麻烦|能不能|我想|我希望)\s*", "", text.strip()).rstrip("。！？!? ").strip()
    if _OTHER.search(text):
        return None
    if _EXPAND_CURRENT.fullmatch(text):
        return ("width", "这张图", "wide")
    if text in _RESET:
        return ("reset", "", "")
    if match := _FOCUS.fullmatch(text):
        return ("focus", match["figure"].strip(), "")
    if match := _MOVE.fullmatch(text):
        return ("after", match["figure"].strip(), match["anchor"].strip())
    if (match := _SIZE.fullmatch(text) or _SIZE_FIRST.fullmatch(text)) and (
        match["figure"] not in ("网页", "原文", "预览", "左边", "右边", "工作台")
    ):
        width = ("default" if match["size"] == "恢复默认宽度" else
                 "reading" if match["size"].startswith(("收", "缩", "窄", "和正文")) else "wide")
        return ("width", match["figure"].strip(), width)
    return None


def _name(value):
    return value.strip().removesuffix("这张图").removesuffix("图表").removesuffix("图").strip()


def figure_headings(body):
    """Only actual, bounded Markdown section headings are valid destinations."""
    headings = []
    fence = None
    for line in body.splitlines():
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$",line)
        if marker:
            fence = marker[1] if fence is None else (
                None if marker[1][0] == fence[0] and len(marker[1]) >= len(fence) and not marker[2].strip() else fence)
        elif fence is None and (match := re.match(r"^ {0,3}#{1,6}[ \t]+(.{1,80})$",line)):
            headings.append(match[1].strip())
    return [heading for heading,count in Counter(headings).items() if count == 1]


def apply_figure_layout(parts, previous, operation, block=None, headings=()):
    kind, target, argument = operation
    visual = [(i, part["title"], part.get("layout", {}).get("type")) for i, part in enumerate(parts)
              if part.get("layout", {}).get("type") in {"chart", "diagram"}]
    candidates = [(i, title) for i, title, _ in visual]
    counts = Counter(title for _, title in candidates)
    charts = [(i, title) for i, title in candidates if counts[title] == 1]
    titles = {title for _, title in charts}
    chart_only = {i for i, _, part_type in visual if part_type == "chart"}
    if kind != "width":
        charts = [(i, title) for i, title in charts if i in chart_only]

    def resolve(value, *, section=False):
        if value in _THIS:
            matched = [title for i, title in charts if block is None or i == block]
        else:
            plain = _name(value)
            matched = [title for _, title in charts if title == value or _name(title) == plain]
            if not matched and plain:
                matched = [title for _, title in charts if plain in title]
        if not matched and section:
            if value in headings:
                return value
            matched = [heading for heading in headings if value in heading]
        if len(matched) != 1:
            raise UserError("请说出要移动的完整图表标题，或说清目标章节。")
        return matched[0]

    if kind == "reset":
        return {}, "已恢复原来的图表排版。"
    figure = resolve(target)
    previous = previous if isinstance(previous, dict) else {}
    widths = {key: value for key, value in previous.get("widths", {}).items()
              if key in titles and value in ("reading", "wide")}
    edges = {item["figure"]: item["anchor"] for item in previous.get("after", [])
             if item.get("figure") in titles and item.get("anchor") in titles.union(headings)}
    focus = previous.get("focus")
    if not isinstance(focus, str) or focus not in titles:
        focus = None
    if kind == "focus":
        focus = figure
        notice = f"已聚焦「{figure}」。"
    elif kind == "width":
        if argument == "default":
            widths.pop(figure, None)
        else:
            widths[figure] = argument
        notice = f"已调整「{figure}」的显示宽度。"
    else:
        anchor = resolve(argument, section=True)
        cursor = anchor
        seen = {figure}
        while cursor is not None:
            if cursor in seen:
                raise UserError("这会和已有的图表顺序冲突。可先说「恢复图表布局」。")
            seen.add(cursor)
            cursor = edges.get(cursor)
        # Remove before adding so a repeated move has the latest ordering.
        edges.pop(figure, None)
        edges[figure] = anchor
        notice = f"已将「{figure}」移到「{anchor}」之后。"
    order = []
    visited = set()
    def place(name):
        if name in visited or name not in edges:
            return
        visited.add(name)
        place(edges[name])
        order.append({"figure": name, "anchor": edges[name]})
    for name in edges:
        place(name)
    return {**({"widths": widths} if widths else {}), **({"after": order} if order else {}),
            **({"focus": focus} if focus else {})}, notice
