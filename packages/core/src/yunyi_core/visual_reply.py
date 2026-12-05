"""只读可视化的模型输出。工具参数不进入普通对话的 Markdown。"""

import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from .components import normalized_component
from .streaming_reply import _Envelope

Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=54)]
Small = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=24)]
Key = Annotated[str, StringConstraints(pattern=r"^[A-Za-z][A-Za-z0-9_-]{0,31}$")]
Rank = Annotated[int, Field(ge=0, le=23)]
Lane = Annotated[int, Field(ge=0, le=4)]
Prose = Annotated[str, StringConstraints(max_length=3000)]
INTERNAL = re.compile(r'[`~]{3,}\s*(?:yunyi-openui|mermaid|json)\b|\{\s*"(?:body|components?|memory_sources)"\s*:|^\s*(?:\w+\s*=\s*)?(?:FlowChart|FlowNode|FlowEdge|Visual)\s*\(', re.I | re.M)


class Shape(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class FlowNode(Shape):
    id: Key
    label: Label
    rank: Rank = Field(description="从 0 开始的层号")
    lane: Lane = Field(description="从 0 开始的列号")
    shape: Literal["process", "decision", "terminal"]


class FlowEdge(Shape):
    source: Key
    target: Key
    label: Small | None = None


class VisualReply(Shape):
    body: Prose = Field(description="图前的简短 Markdown 正文，不能包含图形源码")
    title: Label


class FlowReply(VisualReply):
    lanes: Annotated[int, Field(ge=1, le=5)]
    nodes: Annotated[list[FlowNode], Field(min_length=2, max_length=24)]
    edges: Annotated[list[FlowEdge], Field(min_length=1, max_length=36)]
    tail: Prose = Field(description="图后的简短说明，可为空，不能包含图形源码")


class Series(Shape):
    label: Label
    values: Annotated[list[float | None], Field(min_length=1, max_length=32)]


class ChartReply(VisualReply):
    unit: Annotated[str, StringConstraints(max_length=24)]
    categories: Annotated[list[Label], Field(min_length=1, max_length=32)]
    series: Annotated[list[Series], Field(min_length=1, max_length=4)]
    tail: Prose = Field(description="图后的简短说明，可为空，不能包含图形源码")


class TableReply(VisualReply):
    columns: Annotated[list[Small], Field(min_length=1, max_length=8)]
    rows: Annotated[list[list[Annotated[str, StringConstraints(max_length=160)]]], Field(min_length=1, max_length=30)]
    tail: Prose = Field(description="图后的简短说明，可为空，不能包含图形源码")


OUTPUTS = {"flow": FlowReply, "line": ChartReply, "bar": ChartReply, "table": TableReply}
OUTPUT_NAMES = {"flow": "deliver_flowchart", "line": "deliver_line_chart", "bar": "deliver_bar_chart",
                "table": "deliver_table"}
DEFINITION = {
    "flow": "提交一张流程图。按阅读顺序提供 body、title、lanes、nodes、edges、tail。"
            "主干按层顺序向下。分支节点可在同一层用不同列，每个节点位置与 id 唯一。"
            "判断分支在连线上标是和否，source 和 target 引用已有节点。串联只用一列。",
    "line": "提交一张分类折线图。依次填写 body、title、unit、categories、series、tail；缺值用 null。",
    "bar": "提交一张分类柱状图。依次填写 body、title、unit、categories、series、tail；缺值用 null。",
    "table": "提交一个小表格。依次填写 body、title、columns、rows、tail；所有行和列数一致。",
}


def _safe_text(value):
    if not isinstance(value, str):
        return ""
    return INTERNAL.split(value[:3000], maxsplit=1)[0].strip()


def _items(shape, values, limit):
    if isinstance(values, list):
        for value in values[:limit]:
            try:
                result = shape.model_validate(value)
            except ValidationError:
                continue
            if not INTERNAL.search(getattr(result, "label", "") or ""):
                yield result.model_dump(exclude_none=True)


def _layout(kind, values):
    title = _safe_text(values.get("title"))
    if not title or len(title) > 54 or title != values.get("title"):
        return None
    if kind == "flow":
        lanes = values.get("lanes")
        if type(lanes) is not int or not 1 <= lanes <= 5:
            return None
        ids, slots, routes = set(), set(), set()
        nodes, edges = [], []
        for node in _items(FlowNode, values.get("nodes"), 24):
            pos = node["rank"], node["lane"]
            if node["id"] not in ids and pos not in slots and pos[1] < lanes:
                nodes.append(node)
                ids.add(node["id"])
                slots.add(pos)
        for edge in _items(FlowEdge, values.get("edges"), 36):
            source, target = edge.pop("source"), edge.pop("target")
            if source in ids and target in ids and (source, target) not in routes:
                edges.append({"from": source, "to": target, **edge})
                routes.add((source, target))
        return {"type": "diagram", "kind": "flow", "title": title, "flowLanes": lanes,
                "nodes": nodes, "edges": edges}
    if kind == "table":
        columns = values.get("columns")
        if not isinstance(columns, list) or not 1 <= len(columns) <= 8 or not all(
            isinstance(col, str) and 0 < len(col) <= 24 and not INTERNAL.search(col) for col in columns
        ):
            return None
        raw_rows = values.get("rows")
        if not isinstance(raw_rows, list):
            return None
        rows = [row for row in raw_rows[:30] if isinstance(row, list) and len(row) == len(columns)
                and all(isinstance(cell, str) and len(cell) <= 160 and not INTERNAL.search(cell) for cell in row)]
        return {"type": "table", "title": title, "columns": columns, "rows": rows[:30]} if rows else None
    categories, unit = values.get("categories"), values.get("unit")
    if not isinstance(categories, list) or not 1 <= len(categories) <= 32 or not isinstance(unit, str) or len(unit) > 24:
        return None
    if any(not isinstance(c, str) or not c or len(c) > 54 or INTERNAL.search(c) for c in categories) or INTERNAL.search(unit):
        return None
    series = [row for row in _items(Series, values.get("series"), 4) if len(row["values"]) == len(categories)]
    return ({"type": "chart", "kind": kind, "title": title, "x": {"label": "类别"},
             "y": {"label": "数值", "unit": unit}, "categories": categories, "series": series} if series else None)


def project_visual(kind, values, *, complete=False):
    """仅发经过验证的完整元素；坏数组条目不可成为正常完成结果。"""
    if not isinstance(values, dict):
        return "", []
    body = _safe_text(values.get("body"))
    layout = _layout(kind, values)
    panel = normalized_component({"type": "panel", "title": layout["title"], "layout": layout}) if layout else None
    if complete:
        if panel is None or any(INTERNAL.search(values.get(k) or "") for k in ("body", "tail")):
            raise ValueError("图形或正文不符合展示约定")
        for field in {"flow": ("nodes", "edges"), "table": ("rows",)}.get(kind, ("series",)):
            if len(layout[field]) != len(values[field]):
                raise ValueError("有重复、越界或悬空元素，或数据列数不一致")
    if panel is not None:
        panel["after"] = len(body)
    tail = _safe_text(values.get("tail"))
    return "\n\n".join(p for p in (body, tail) if p), [panel] if panel else []


class VisualDraft:
    """独立接收工具参数增量。只投影字段和数组项，不向正文传递参数原串。"""
    def __init__(self, kind):
        self.kind, self.wire, self.size = kind, None, 0
        self.closed = False
        self.mapping = None

    def feed(self, args):
        if isinstance(args, dict):
            if args:
                self.mapping = {**(self.mapping or {}), **args}
            return
        if not isinstance(args, str) or self.closed:
            return
        self.size += len(args)
        if self.size > 32_000:
            self.closed = True
            return
        for ch in args:
            try:
                if self.wire is None:
                    if ch.isspace():
                        continue
                    if ch != "{":
                        raise ValueError
                    self.wire = _Envelope("{")
                else:
                    self.wire.consume(ch)
                if not self.wire.stack:
                    self.closed = True
                    break
            except (ValueError, OverflowError, IndexError):
                self.closed = True
                return

    def snapshot(self):
        if not self.wire:
            return project_visual(self.kind, self.mapping)
        values = dict(self.wire.root)
        for frame in self.wire.stack:
            if len(frame.path) == 1 and isinstance(frame.value, list):
                values[frame.path[0]] = frame.value
        return project_visual(self.kind, values)
