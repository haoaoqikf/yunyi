"""同批统计图的数据契约、流式投影与整组交付。"""
import json
import logging
import re
from hashlib import sha256
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, StringConstraints, ValidationError, WithJsonSchema

from pydantic_ai import ModelRetry, RunContext, ToolOutput
from pydantic_ai.messages import ToolReturnPart

from ..answer_page import AnswerPageInput, join_page_declaration
from ..chart_schema import batch_chart_appearance, chart_appearance_schema
from ..components import normalized_component
from ..cognitive_layout import FigurePoint, explanation_fields
from ..replies import replace_missing_visual, wire_with_components
from .desktop_composition import CompositionCell, Skeleton, checked_placements, skeleton_placements

ChartAppearanceInput = Annotated[Any, WithJsonSchema(chart_appearance_schema())]

REPORT_MARK = "<!-- yunyi-report -->\n\n"

# 只描述数据，不让模型为同一横轴复制图表配置。最终每张图仍经过相同验证。
class ComparisonSeries(BaseModel):
    label: Annotated[str, StringConstraints(min_length=1, max_length=60)]
    values: Annotated[list[float | None], Field(min_length=2, max_length=24)]


class ComparisonChart(BaseModel):
    title: Annotated[str, StringConstraints(min_length=1, max_length=60)]
    kind: Literal["line", "bar"]
    unit: Annotated[str, StringConstraints(max_length=24)]
    series: Annotated[list[ComparisonSeries], Field(min_length=1, max_length=6)]
    appearance: ChartAppearanceInput = None


class VisualComparison(BaseModel):
    axis: Annotated[str, StringConstraints(min_length=1, max_length=40)]
    categories: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=40)]],
                          Field(min_length=2, max_length=24)]
    charts: Annotated[list[ComparisonChart], Field(min_length=1, max_length=4)]
    appearance: ChartAppearanceInput = None


class ChartAxis(BaseModel):
    key: Annotated[str, StringConstraints(min_length=1, max_length=40)]
    label: Annotated[str, StringConstraints(min_length=1, max_length=40)]
    categories: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=40)]],
                          Field(min_length=2, max_length=24)]


class BatchChart(ComparisonChart):
    axis: Annotated[str, StringConstraints(min_length=1, max_length=40)]


class PublicSeriesChart(BaseModel):
    title: Annotated[str, StringConstraints(min_length=1, max_length=60)]
    kind: Literal["line", "bar"]
    unit: Annotated[str, StringConstraints(max_length=24)]
    axis: Annotated[str, StringConstraints(min_length=1, max_length=40)]

    appearance: ChartAppearanceInput = None


class KnownBatchChart(BaseModel):
    title: Annotated[str, StringConstraints(min_length=1, max_length=60)]
    kind: Literal["line", "bar"]
    metric: Annotated[str, StringConstraints(min_length=1, max_length=60)]
    appearance: ChartAppearanceInput = None


def _known_axis(provided):
    return ChartAxis(key="given", label="年份", categories=list(provided[0]))


def _known_chart(chart, provided):
    original = provided[1].get(chart.metric)
    if original is None:
        return None
    unit, values = original
    return BatchChart(title=chart.title, kind=chart.kind, axis="given", unit=unit,
                      series=[ComparisonSeries(label=chart.metric, values=list(values))],
                      appearance=chart.appearance)


class ChartNarrativeSection(BaseModel):
    heading: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    explanation: Annotated[str, StringConstraints(max_length=1200)] = Field("", description="图后完整正文，保留长分析和来源，不复述卡内短解读")
    context: Annotated[str, StringConstraints(max_length=100)] = Field("", description="图组共用口径或阅读限制")
    insights: Annotated[dict[str, Annotated[str, StringConstraints(max_length=80)]], Field(max_length=3)] = Field(
        default_factory=dict, description="已交付的完整图名对应一条短解读；不重复开场或主图旁的 takeaway / note")
    figures: Annotated[list[str], Field(min_length=1, max_length=3)]
    relation: Literal["sequence", "explain", "parallel", "compare", "support", "overview", "canvas", "composition"] | None = Field(
        None, description="描述阅读关系。compare 仅同图种、横轴、单位；sequence 按原顺序；explain 用短结论；overview 首图为主视觉；canvas 是围绕开场简短结论的三证据卡")
    skeleton: Skeleton | None = Field(None, description="按阅读目的选骨架；figures 的顺序决定区域角色")
    placements: Annotated[list[CompositionCell], Field(max_length=4)] | None = Field(
        None, description="composition 的完整二维安排；图名与 figures 完全对应，可加一个短文位 $reading")
    share: Literal[6, 7, 8] | None = None
    layout: Literal["reading", "lead", "pair", "compare", "wide"] | None = None
    takeaway: Annotated[str, StringConstraints(max_length=60)] = ""
    note: Annotated[str, StringConstraints(max_length=180)] = ""
    points: Annotated[list[FigurePoint], Field(max_length=3)] = Field(
        default_factory=list, description="主图同时有多个需要解释的证据时，列 2～3 条小标题解读")


def chart_narrative(opening, sections, titles):
    """Render only links to charts from this response; never re-emit their payload."""
    available = set(titles)
    headline = opening.strip()
    editorial = bool(sections and sections[0].skeleton in {"focus", "comparison"})
    if (editorial and 0 < len(headline) <= 90 and "\n" not in headline
            and not headline.startswith(("#", "-", "*", ">", "`"))
            and not re.search(r"[。！？!?](?=.+)", headline)):
        headline = f"## {headline}"
    blocks = [REPORT_MARK.strip(), headline]
    for section in sections:
        names = [title for title in dict.fromkeys(section.figures) if title in available]
        available.difference_update(names)
        heading = " ".join(section.heading.split())
        explanation = section.explanation.strip()
        if not heading:
            continue
        blocks.append(f"## {heading}")
        if names:
            layout = section.layout
            if (layout in ("pair", "compare") and len(names) != 2) or (layout == "lead" and len(names) != 1):
                layout = "reading"
            references = {"figures": names}
            if section.relation:
                expected = {"explain": 1, "parallel": 2, "compare": 2, "support": 2, "overview": 3, "canvas": 3}
                relation = section.relation if expected.get(section.relation, len(names)) == len(names) else "sequence"
                references["relation"] = relation
                if relation in ("explain", "support") and section.share is not None:
                    references["share"] = section.share
            elif layout:
                references["layout"] = layout
            for key in ("takeaway", "note", "context"):
                value = " ".join(getattr(section, key).split())
                if value:
                    references[key] = value
            points = explanation_fields({"points": [point.model_dump() for point in section.points]}).get("points")
            if points and (len(names) == 1 or section.relation == "composition"):
                references["points"] = points
            if section.skeleton or section.relation == "composition":
                inline_prose = section.skeleton == "evidence" and bool(explanation)
                reading = bool(inline_prose or any(references.get(key) for key in ("takeaway", "note", "points", "context")))
                values = None
                if len(names) == len(section.figures):
                    values = checked_placements(section.placements, names, reading=reading)
                    if values is None and section.skeleton:
                        values = skeleton_placements(section.skeleton, names, reading=reading, share=section.share)
                if values is not None:
                    references["relation"] = "composition"
                    references["placements"] = values
                    if section.skeleton:
                        references["skeleton"] = section.skeleton
                    if inline_prose:
                        references["proseLength"] = len(explanation)
                else:
                    references["relation"] = "sequence"
            insights = {name: " ".join(section.insights[name].split()) for name in names if section.insights.get(name, "").strip()}
            if insights:
                references["insights"] = insights
            # Escape angle brackets so prose inside a placement cannot close its HTML comment.
            marker = json.dumps(references, ensure_ascii=False).replace("<", r"\u003c").replace(">", r"\u003e")
            blocks.append("<!-- yunyi-figures: " + marker + " -->")
        else:
            blocks.extend((section.takeaway.strip(), section.note.strip(), section.context.strip()))
            blocks.extend(f"**{point.title.strip()}**：{point.text.strip()}" for point in section.points)
        blocks.append(explanation)
    return "\n\n".join(block for block in blocks if block)


def chart_group_size(request):
    """A counted group has a fixed size; an explicitly grouped set may choose 2–4."""
    if re.search(r"(?:不要|不用|无需|不需要|别)\s*(?:画|做|给我|生成|展示)?\s*(?:([二两三四2-4])\s*张|多张|一组)\s*(?:内置|统计)?\s*(?:图|柱状图|折线图)", request):
        return 0
    match = re.search(r"(?<![0-9])([二两三四2-4])\s*(?:张|幅|个)\s*(?:内置|统计|独立|对比|数据){0,2}(?:图表?|柱状图|折线图)", request)
    if match:
        return {"二": 2, "两": 2, "三": 3, "四": 4, "2": 2, "3": 3, "4": 4}[match[1]]
    return None if re.search(r"(?:多张|一组)\s*(?:内置|统计)?\s*(?:图表|柱状图|折线图)", request) else 0


def required_chart_source(request):
    urls = re.findall(r"https?://[^\s<>）)。，；、]+", request)
    if len(urls) == 1 and re.search(r"(?:只|仅)\s*(?:使用|用|依据|根据)\s*(?:(?:这次|本次)(?:读取|获取)到|指定的(?:数据源|来源)|(?:这个|该|此|上述)(?:数据源|来源|链接|网页|接口))", request):
        return urls[0].rstrip(".,;")
    return ""


def received_chart_source(part, url):
    if not isinstance(part, ToolReturnPart) or part.outcome != "success":
        return False
    if part.tool_name == "web_fetch":
        pages = [part.content]
    elif part.tool_name == "read_web_batch" and isinstance(part.content, list):
        pages = [row for row in part.content if isinstance(row, dict) and row.get("status") == "read"]
    elif part.tool_name == "search_web_batch" and isinstance(part.content, list):
        pages = [row for group in part.content if isinstance(group, dict) and group.get("status") == "evidence"
                 and isinstance(group.get("sources"), list)
                 for row in group["sources"] if isinstance(row, dict) and row.get("status") == "read"]
    else:
        return False
    return any(isinstance(page, dict) and page.get("url") == url
               and isinstance(page.get("content"), str) and page["content"].strip()
               for page in pages)


def _batch_node(chart, axis, appearance, index, count, entities):
    node = {
        "type": "chart", "title": chart.title, "kind": chart.kind,
        "x": {"label": axis.label}, "y": {"label": chart.title, "unit": chart.unit},
        "categories": axis.categories,
        "series": [series.model_dump() for series in chart.series] if isinstance(chart, BatchChart)
        else [{"label": chart.title, "values": []}],
    }
    if style := batch_chart_appearance(node, appearance, chart.appearance, index=index, count=count, entities=entities):
        node["appearance"] = style
    return node


def _batch_card(node):
    issues = []
    card = normalized_component({"type": "panel", "title": node["title"], "layout": node}, issues=issues)
    return card if not issues else None


def progressive_chart_group(fields, *, size=4, targets=(), pure_gallery=False, provided=None):
    """Project complete children only, with stable authored positions and normal chart validation."""
    raw_sections = fields.get("sections")
    if "sections" not in fields and not pure_gallery and not fields.get("answer_page"):
        return None
    summary = fields.get("summary")
    if not isinstance(summary, str) or not summary.strip():
        return None
    raw_axes, raw_charts = fields.get("axes", []), fields.get("charts", [])
    if not isinstance(raw_axes, list) or not isinstance(raw_charts, list) or len(raw_axes) > 4 or len(raw_charts) > 4:
        return None
    if raw_sections is not None and (not isinstance(raw_sections, list) or len(raw_sections) > 4):
        return None
    try:
        sections = [ChartNarrativeSection.model_validate(raw) for raw in raw_sections or ()]
        axes = {"given": _known_axis(provided)} if provided else {
            axis.key: axis for axis in map(ChartAxis.model_validate, raw_axes)
        }
    except ValidationError:
        return None
    titles = list(dict.fromkeys(title for section in sections for title in section.figures))
    if not sections and not pure_gallery and not fields.get("answer_page"):
        return None
    body = chart_narrative(summary[:400].strip(), sections, titles) if sections else summary[:400].strip()
    cards, entities, seen, metrics = [], {}, set(), set()
    for index, raw in enumerate(raw_charts[:size]):
        try:
            if provided:
                known = KnownBatchChart.model_validate(raw)
                if known.metric in metrics:
                    continue
                chart = _known_chart(known, provided)
                if chart is None:
                    continue
            else:
                chart = BatchChart.model_validate(raw)
        except ValidationError:
            continue
        if chart.title in seen or (sections and chart.title not in titles) or chart.axis not in axes:
            continue
        if targets and ("chart", chart.kind) not in targets:
            continue
        if card := _batch_card(_batch_node(chart, axes[chart.axis], fields.get("appearance"), index, size, entities)):
            seen.add(chart.title)
            if provided:
                metrics.add(known.metric)
            cards.append({**card, "after":len(body)})
    return join_page_declaration(fields.get("answer_page"), body, cards)


def chart_group_output(turn, size, targets, on_preserve, request, *, automatic=False, provided=None):
    required_source = "" if automatic else required_chart_source(request)
    accepted = {}
    opening = ""
    retried = False
    intended_count = size
    planned_sections = ()
    page_plan = None
    entities = {}
    accepted_metrics = set()

    def finalize(ctx, summary, axes, charts, sections=(), appearance=None, answer_page=None):
        nonlocal opening, retried, intended_count, planned_sections, page_plan
        planned_sections = planned_sections or sections
        page_plan = page_plan or answer_page
        intended_count = intended_count or max(1 if automatic else 2, len(charts))
        if required_source and not any(
            received_chart_source(part, required_source)
            for message in ctx.messages for part in message.parts
        ):
            turn.group_finished = True
            return "未读到你指定的来源，本轮未生成图表。"
        official_series = turn.public_series.get(required_source)
        # The model's narrative may repeat an unverified numeric calculation. For a
        # registered data source, leave results to the deterministically compiled charts.
        opening = ("按你指定的来源整理，计算结果见图表。" if official_series else opening or summary.strip())
        if required_source and required_source not in opening:
            opening = "\n\n".join(filter(None, [opening, f"来源：<{required_source}>"]))
        turn.batch_opening = opening
        by_key = {axis.key: axis for axis in axes}
        failed = []
        nodes = []
        metrics_by_title = {}
        reserved_metrics = set(accepted_metrics)
        for index, chart in enumerate(charts, start=len(accepted)):
            if chart.title in accepted:
                continue
            if provided:
                metric = chart.metric
                if metric in reserved_metrics:
                    continue
                compiled = _known_chart(chart, provided)
                if compiled is None:
                    failed.append(chart.title)
                    continue
                chart = compiled
            axis = by_key.get(chart.axis)
            if axis is None or (targets and ("chart", chart.kind) not in targets):
                failed.append(chart.title)
                continue
            nodes.append(_batch_node(chart, axis, appearance, index, intended_count, entities))
            if provided:
                reserved_metrics.add(metric)
                metrics_by_title[chart.title] = metric
        if nodes and official_series:
            from ..authoritative_charts import verified_chart_values

            # Verify each chart independently; a malformed axis or unsupported
            # transform must not discard its valid siblings.
            verified = []
            for node in nodes:
                calculated = verified_chart_values(request, official_series, [node])
                if calculated is None:
                    failed.append(node["title"])
                else:
                    verified.extend(calculated)
            nodes = verified
        elif nodes and isinstance(charts[0], PublicSeriesChart):
            nodes = []  # The registered fetch adapter must actually have returned data.
        for node in nodes:
            title = node["title"]
            if title in accepted:
                continue
            if official_series:
                node["select"] = "point"
            card = _batch_card(node)
            if card and len(accepted) < intended_count:
                if official_series:
                    card["period_binding"] = sha256(required_source.encode()).hexdigest()[:24]
                accepted[title] = card
                if provided:
                    accepted_metrics.add(metrics_by_title[title])
                turn.cards.append(card)
                turn.failures.pop(title, None)
            else:
                failed.append(title)
        body = chart_narrative(opening, planned_sections, accepted) if planned_sections and not official_series else opening
        body, parts = join_page_declaration(page_plan, body, turn.merge(body, []))
        missing = intended_count - len(accepted)
        complete = not missing and set(targets) <= {
            ("chart", card["layout"]["kind"]) for card in accepted.values()
        }
        if not complete and not retried:
            retried = True
            logging.info("chart batch retry missing=%d invalid=%d accepted=%d", missing, len(failed), len(accepted))
            if body and on_preserve:
                on_preserve(body, parts)
            missing_metrics = (
                "本轮只补这些原指标名：" + "、".join(metric for metric in provided[1] if metric not in accepted_metrics) + "。"
                if provided else ""
            )
            raise ModelRetry(f"已交付：{'、'.join(accepted) or '无'}；未通过：{'、'.join(failed) or '无'}。"
                             + missing_metrics +
                             f"仅使用已核验的数据补交 {max(0, missing)} 张图，横轴必须存在且数值长度与类别一致。"
                             "不要重查已有数据，也不要重复提交有效图；没有数据请用正文说明。")
        turn.group_finished = True
        if not complete:
            return replace_missing_visual(body, parts, [], len(body), "部分图表未能生成。")
        return wire_with_components(body, parts, [])

    def deliver_chart_group(
        ctx: RunContext, summary: str, axes: Annotated[list[ChartAxis], Field(max_length=4)],
        *, answer_page: AnswerPageInput = None,
        sections: Annotated[list[ChartNarrativeSection], Field(max_length=4)] | None = None,
        charts: Annotated[list[BatchChart], Field(max_length=4)],
        appearance: ChartAppearanceInput = None,
    ) -> str:
        """一次交付正文和统计图。按 summary、axes、sections、charts 顺序输出字段，让图在对应位置逐张出现。
        summary 是首屏判断；先用 sections 安排主证据、同组短说明与后续分析，然后才填 charts。多图按主题组织，详细解释写在
        explanation，figures 精确引用同批 charts 的 title。文字与图表按观点分组；独立图可纵向阅读。
        优先用 skeleton 选择阅读布局，figures 按区域角色排序。evidence 将 explanation 放在证据旁；其余布局放在图之后。纯出图可省略 sections。
        共用类别只定义一次横轴；缺值用 null。有需要用 appearance 传共用的颜色映射，单图自己的 appearance 优先。
        没有核验数据就改用文字说明。已有有效图时只补未交付的图。
        """
        return finalize(ctx, summary, axes, charts, sections or (), appearance, answer_page)

    def deliver_known_chart_group(
        ctx: RunContext, summary: str,
        sections: Annotated[list[ChartNarrativeSection], Field(max_length=4)] | None,
        charts: Annotated[list[KnownBatchChart], Field(max_length=4)],
        *, answer_page: AnswerPageInput = None,
    ) -> str:
        """一次给出结论和图组，按 summary、sections、charts 顺序；sections 可为 null。
        先交 summary 的判断，再用 sections 安排证据、紧邻解读和后续分析；最后填 charts。sections 用 skeleton 选择阅读布局：reading 顺读、focus 主图+辅证、comparison 等权、evidence 正文+证据、overview 扫视、radial 核心观点+两侧证据。
        figures 和 charts 的 title 一致。每张图的 metric 逐字引用用户提供的指标名，不重抄数值、单位或横轴。
        charts 只用 title、kind、metric 和可选 appearance。相同指标只提交一张；修复时只补尚未交付的指标。
        """
        return finalize(ctx, summary, [_known_axis(provided)], charts, sections or (), answer_page=answer_page)

    def deliver_public_chart_group(
        ctx: RunContext, summary: str, axes: Annotated[list[ChartAxis], Field(max_length=4)],
        charts: Annotated[list[PublicSeriesChart], Field(max_length=4)],
        appearance: ChartAppearanceInput = None, *, answer_page: AnswerPageInput = None,
    ) -> str:
        """读取指定来源后一次交付整组图，无须重抄或计算观测数值。只选标题、图种、单位、对应年份和可选 appearance。
        若一张表示同比增长，在标题中明确说“同比”，单位用“%”；程序用同一来源的逐年原值计算。
        未读到数据时用文字说明；若已有有效图，只补未交付的图。
        """
        return finalize(ctx, summary, axes, charts, appearance=appearance, answer_page=answer_page)

    from ..discovery_datasets import world_bank_observations_request

    output = deliver_known_chart_group if provided else (
        deliver_public_chart_group if required_source and world_bank_observations_request(required_source) else deliver_chart_group
    )
    return ToolOutput(output, name="deliver_chart_group", max_retries=1)
