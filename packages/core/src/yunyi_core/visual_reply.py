"""只读可视化的模型输出。工具参数不进入普通对话的 Markdown。"""

import re
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, WithJsonSchema

from .answer_page import AnswerPageInput, join_page_declaration
from .chart_schema import chart_appearance_schema
from .components import normalized_component
from .cognitive_layout import FigureExplanation, explained_marker, safe_label
from .mortgage import mortgage_presentation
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


class AnswerTopic(Shape):
    heading: Label = Field(description="可独立阅读的内容标题，单行，不带 Markdown 标题标记")
    text: Annotated[str, StringConstraints(min_length=1, max_length=1000)] = Field(
        description="完整单节 Markdown 正文，不包含其他主题的大标题")


class AnswerTextReply(Shape):
    body: Prose = Field(description="先交短开场判断，不重写各主题")
    answer_page: AnswerPageInput = Field(None, description="语义 semantic 计划，必须覆盖全部 sections。各独立 sections 依次为 t1、t2、t3…，开场为 t0")
    sections: Annotated[list[AnswerTopic], Field(min_length=1, max_length=16)]


class VisualReply(Shape):
    body: Prose = Field(description="首屏一句总体判断。若只要图可留空。不要写详细分析或图形源码")
    answer_page: AnswerPageInput = Field(None, description="按同轮编排说明提交 semantic 语义计划；简单直接展示可省略")
    title: Label


class ComposedVisualReply(VisualReply):
    sections: Annotated[list[AnswerTopic], Field(max_length=16)] = Field(default_factory=list, description="独立分析主题；按顺序对应 t1、t2、t3…，避免在 tail 重复。")
    explanation: FigureExplanation | None = Field(None, description="本图需要解释时填写图旁观点；多个可解释的步骤、分支或证据用 points；纯图留空")


class FlowAnnotation(Shape):
    node: Key
    text: Small


class FlowReply(ComposedVisualReply):
    annotation: FlowAnnotation | None = Field(None, description="可选：给一个确有理解价值的已有节点写短注")
    lanes: Annotated[int, Field(ge=1, le=5)]
    nodes: Annotated[list[FlowNode], Field(min_length=2, max_length=24)]
    edges: Annotated[list[FlowEdge], Field(min_length=1, max_length=36)]
    tail: Prose = Field(description="图后的非重复分析或来源，可为空，不能包含图形源码")


class Series(Shape):
    label: Label
    values: Annotated[list[float | None], Field(min_length=1, max_length=32)]


class ChartReply(ComposedVisualReply):
    unit: Annotated[str, StringConstraints(max_length=24)]
    categories: Annotated[list[Label], Field(min_length=1, max_length=32)]
    series: Annotated[list[Series], Field(min_length=1, max_length=4)]
    appearance: Annotated[Any, WithJsonSchema(chart_appearance_schema())] = None
    tail: Prose = Field(description="图后的非重复分析或来源，可为空，不能包含图形源码")


class BarReply(ChartReply):
    palette: Literal["blue", "orange", "teal", "purple"] | None = None
    highlight: Annotated[int, Field(ge=0, le=23)] | None = None
    horizontal: bool = False
    stack: bool = False
    select: Literal["point"] | None = None


class TableReply(ComposedVisualReply):
    columns: Annotated[list[Small], Field(min_length=1, max_length=8)]
    rows: Annotated[list[list[Annotated[str, StringConstraints(max_length=160)]]], Field(min_length=1, max_length=30)]
    tail: Prose = Field(description="图后的非重复分析或来源，可为空，不能包含图形源码")


class MortgageReply(Shape):
    principal: Annotated[float, Field(ge=0.01, le=5000, description="贷款本金，单位万元")]
    rate: Annotated[float, Field(ge=0, le=20, description="年利率百分数，例如 3% 填 3")]
    years: Annotated[int, Field(ge=1, le=50, description="贷款期限，单位年")]


VariableName = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,23}$")]
Formula = Annotated[str, StringConstraints(min_length=1, max_length=160)]


class NumericInput(Shape):
    name: VariableName
    label: Label
    unit: Small | Literal[""]
    min: float
    max: float
    step: Annotated[float, Field(gt=0)]
    default: float


class DerivedValue(Shape):
    name: VariableName
    expr: Formula


class Reading(Shape):
    label: Label
    unit: Small | Literal[""]
    expr: Formula


class NumericPanelReply(VisualReply):
    inputs: Annotated[list[NumericInput], Field(min_length=1, max_length=3)]
    computed: Annotated[list[DerivedValue], Field(max_length=8)]
    readings: Annotated[list[Reading], Field(min_length=1, max_length=6)]
    tail: Prose


OUTPUTS = {"answer_text": AnswerTextReply, "flow": FlowReply, "line": ChartReply, "bar": BarReply, "table": TableReply,
           "mortgage": MortgageReply, "numeric_panel": NumericPanelReply}
OUTPUT_NAMES = {"answer_text": "deliver_answer_page", "flow": "deliver_flowchart", "line": "deliver_line_chart", "bar": "deliver_bar_chart",
                "table": "deliver_table", "mortgage": "calculate_mortgage",
                "numeric_panel": "deliver_numeric_panel"}
DEFINITION = {
    "answer_text": "提交纯文字整页。先给短 body，再给 answer_page，最后逐条给 sections 的 heading 和 text。sections 只收用户要分析的独立主题，不额外添加总评、共同提醒或虚构主题；共通说明仅放在 body 通栏。各主题互相独立时为 t1、t2、t3 等分别建立认知单元，声明 independent 关系、同等重要度并逐一覆盖全部小节；t0 为开场。不要输出表格、图形或网页来代替独立主题，也不要在正文重复小节。",
    "mortgage": "调用已登记的房贷计算。提取用户给定的贷款本金、年利率、整数年限，"
                "保留原数值和单位换算；缺少参数时分别用示例 100 万、3%、30 年。不要输出公式或界面结构。",
    "numeric_panel": "提交数值联动读数面板。inputs 是有界滑杆参数，readings 是读数，核心负责布局与绑定。"
                     "expr 只能引用声明的小写变量，幂用 ^。使用一致单位，可用 if 处理边界。"
                     "body 写独立可读的简短解释，tail 写口径，不宣称控件已交付。",
    "flow": "提交一张流程图。先给一句 body、title 和紧贴图的 explanation，再给 annotation（可选）、lanes、nodes、edges、tail。"
            "主干按层顺序向下，解释机制时优先约 4～8 个关键节点，用 explanation.points 解释重要分支；不同主题的后续分析放 tail，独立主题用 2～3 个同级 Markdown 二级标题，同题各角度用一个二级标题下的 2～3 个三级标题。分支节点可在同一层用不同列，每个节点位置与 id 唯一。"
            "判断分支在连线上标是和否，source 和 target 引用已有节点。串联只用一列。",
    "line": "提交一张分类折线图。依次填写 body、title、explanation（按需）、unit、categories、series、tail；缺值用 null。需要时可用 appearance 指定颜色、线型和强调的分类。",
    "bar": "提交一张分类柱状图。依次填写 body、title、explanation（按需）、unit、categories、series、tail；缺值用 null，零值用 0。"
           "可选 appearance 用于指定颜色、分色方式、图例、标签和强调的分类。长分类名可用 horizontal=true，"
           "只有同单位的累加分量才用 stack=true，需要点选时用 select=point。单系列可用 highlight 指定需强调的真实分类索引（从 0 开始）。不要声明不存在的周期控件。",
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
    presentation = {key: values[key] for key in ("palette", "highlight", "horizontal", "stack", "select")
                    if kind == "bar" and values.get(key) is not None}
    if "appearance" in values:
        presentation["appearance"] = values["appearance"]
    return ({"type": "chart", "kind": kind, "title": title, "x": {"label": "类别"},
             "y": {"label": "数值", "unit": unit}, "categories": categories, "series": series,
             **presentation} if series else None)


def _numeric_panel(values, *, complete):
    try:
        model = NumericPanelReply.model_validate(values)
    except ValidationError as exc:
        if complete:
            raise ValueError("面板输入或读数不符合约定") from exc
        return _safe_text(values.get("body")), []
    if any(not entry.min < entry.max or not entry.min <= entry.default <= entry.max
           for entry in model.inputs):
        if complete:
            raise ValueError("输入范围须满足 min < max 且包含 default")
        return _safe_text(model.body), []
    state = [{"kind": "number", **entry.model_dump()} for entry in model.inputs]
    computed = [entry.model_dump() for entry in model.computed]
    children = [{"type": "slider", "bind": entry.name} for entry in model.inputs]
    children.extend({"type": "metric", "label": reading.label, "unit": reading.unit,
                     "value": {"expr": reading.expr}} for reading in model.readings)
    issues = []
    panel = normalized_component({
        "type": "panel", "title": model.title, "state": state, "computed": computed,
        "layout": {"type": "vstack", "children": children},
    }, issues=issues)
    body = _safe_text(model.body)
    if (panel is None or len(panel["state"]) != len(state) or len(panel["computed"]) != len(computed)
            or len(panel["layout"]["children"]) != len(children)
            or any(INTERNAL.search(value) for value in (model.body, model.tail, model.title))):
        if complete:
            raise ValueError("面板存在无效或重复的变量、公式或读数" + ("：" + "；".join(issues) if issues else ""))
        return body, []
    return join_page_declaration(values.get("answer_page"), "\n\n".join(filter(None, (body, _safe_text(model.tail)))), [{**panel, "after": len(body)}])


def _sectioned(values):
    return [
        "## " + " ".join(title.split()) + "\n\n" + prose
        for raw in values.get("sections", [])[:16] if isinstance(raw, dict)
        if (title := _safe_text(raw.get("heading"))) and (prose := _safe_text(raw.get("text")))
    ] if isinstance(values.get("sections"), list) else []


def project_visual(kind, values, *, complete=False):
    """仅发经过验证的完整元素；坏数组条目不可成为正常完成结果。"""
    if not isinstance(values, dict):
        return "", []
    if kind == "answer_text":
        body = "\n\n".join(filter(None, (_safe_text(values.get("body")), *_sectioned(values))))
        return join_page_declaration(values.get("answer_page"), body, [])
    if kind == "mortgage":
        try:
            params = MortgageReply.model_validate(values)
        except ValidationError as exc:
            if complete:
                raise ValueError("贷款本金、利率或期限超出试算范围") from exc
            return "", []
        return mortgage_presentation(**params.model_dump())
    if kind == "numeric_panel":
        return _numeric_panel(values, complete=complete)
    body = _safe_text(values.get("body"))
    layout = _layout(kind, values)
    panel = normalized_component({"type": "panel", "title": layout["title"], "layout": layout}) if layout else None
    if complete:
        if panel is None or any(INTERNAL.search(values.get(k) or "") for k in ("body", "tail")):
            raise ValueError("图形或正文不符合展示约定")
        for field in {"flow": ("nodes", "edges"), "table": ("rows",)}.get(kind, ("series",)):
            if len(layout[field]) != len(values[field]):
                raise ValueError("有重复、越界或悬空元素，或数据列数不一致")
    tail = _safe_text(values.get("tail"))
    title = values.get("title")
    explanation = values.get("explanation")
    annotation = None
    candidate = values.get("annotation")
    if kind == "flow" and panel is not None and isinstance(candidate, dict):
        note = safe_label(candidate.get("text"), 24)
        if note and any(node["id"] == candidate.get("node") for node in layout["nodes"]):
            annotation = {"node": candidate["node"], "text": note}
    marker = explained_marker(title, explanation, annotation) if (panel is not None or not complete) else ""
    if panel is not None:
        panel["after"] = len(body)
    return join_page_declaration(values.get("answer_page"), "\n\n".join(p for p in (body, marker, *_sectioned(values), tail) if p), [panel] if panel else [])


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

    def fields(self):
        if not self.wire:
            return self.mapping or {}
        values = dict(self.wire.root)
        for frame in self.wire.stack:
            if len(frame.path) == 1 and isinstance(frame.value, list):
                values[frame.path[0]] = frame.value
        return values

    def completed_batch_fields(self):
        if not self.wire:
            return self.mapping or {}
        fields = dict(self.wire.root)
        # Pending arrays expose only complete items. Axes and section layout
        # must close entirely to keep chart positions and scales stable.
        for frame in self.wire.stack:
            if frame.path == ("charts",):
                fields["charts"] = frame.value
        return fields

    def snapshot(self):
        return project_visual(self.kind, self.fields())

    def chart_summary(self):
        # Only a completed string field is projected. Draft axes and values
        # must still pass final validation before they can be drawn.
        return _safe_text(self.fields().get("summary"))
