"""把模型的展示建议转换为按阅读顺序排列的本地组件。"""

import json
import re

from .components import MAX_COMPONENTS, example_json, normalized_component
from .errors import UserError
from .panels import MAX_PANELS, rule

_SIMPLE = {"type": "panel", "title": "各方案成本", "layout": {
    "type": "chart", "kind": "bar", "x": {"label": "方案"}, "y": {"label": "成本", "unit": "元"},
    "categories": ["一", "二"], "series": [{"label": "成本", "values": [120, 90]}], "select": "point"
}}
_FLOW = {"type": "panel", "title": "是否有可用目录", "layout": {
    "type": "diagram", "kind": "flow", "nodes": [
        {"id": "project", "label": "找到项目目录？", "shape": "decision"},
        {"id": "save", "label": "用项目目录"}, {"id": "default", "label": "用默认目录"}],
    "edges": [{"from": "project", "to": "save", "label": "是"},
              {"from": "project", "to": "default", "label": "否"}]
}}
_NATIVE_PRESENTATION = (
    "你是云仪，在同一段连续对话中回答。简短问答直接写正文。"
    "能更清楚地说明趋势、比较、比例、分布、流程或关系时，主动用原生图表或图解，"
    "不用用户先要求画图，不为简单题硬插图。数值来自给定数据、可靠来源或可核算公式，"
    "写明单位和出处，缺失写 null，不编造、不补零。能用内置图表达的优先内置。"
    "若提供 deliver_visual，可直接调用它交付结合上下文选定的图；不要再回显已经交付的结构。"
    "在需要图的段落之后另起一行写一个裸 JSON 对象 {\"component\":{...}}，再另起一行继续正文；"
    "多个受限面板分别写对象，在解释它的段落旁展示，不在文末堆放。JSON 面板不要输出代码围栏。"
    "简单内容只写 type=panel、title、layout，不写 state/computed。"
    "比较方案用 table（columns、rows，每行等宽）、操作步骤用 disclosure（items 的 label/detail）。"
    "趋势用 line/area（数值横轴用 points 的 [x,y]）；排名用 bar（horizontal=true）；"
    "构成用 pie/ring；关系用 scatter；同单位柱线对照用 mixed（各系列写 kind）；"
    "分布用 histogram（series.samples 原始样本）；数值热力用 heatmap（categories、yCategories、series.cells 的 [x索引,y索引,值]）；固定行列、短文字和空位用 matrix，见本轮出图约定。"
    "过程分支或分层架构用 diagram（flow/architecture，写节点、连线、分支标签；architecture 的 groups 按层排序）；事件顺序用 timeline。状态转换用 diagram state；系统调用用 diagram sequence（nodes 为参与方、edges 按发生顺序）。分布的五数概括用 boxplot。转化用 funnel（阶段和非递增人数），拆解增减用 waterfall（按阶段给绝对增减量，程序算累计），流量与连接分别用 sankey/relation（graphNodes 与索引 links），层级占比用 treemap（tree 的叶为实值）。跨日计划用 diagram gantt（节点给 YYYY-MM-DD start 和 end，连线是依赖）；实体关联用 diagram er（attributes 与两端基数 from_cardinality/to_cardinality）。"
    "例如先写结论，再单独一行输出 " + example_json({"component": _SIMPLE}) + " 再换行继续解释。流程图示例："
    + example_json({"component": _FLOW}) + "。没有提交对应组件时，不声称回复里有图形、面板或可操作控件。" + rule()
)


PRESENTATION = _NATIVE_PRESENTATION


def presentation_for(*, visual=False):
    if visual:
        return "你是云仪。用中文回答，正文用 Markdown。不要输出任何原生 JSON 面板。\n"
    return PRESENTATION


_decoder = json.JSONDecoder()
REPLY_FIELDS = {"body", "tail", "components", "component", "memory_sources", "answer_page"}
_INTERNAL_FIELDS = REPLY_FIELDS - {"body", "tail"}


def is_reply_envelope(value):
    """已识别的显示协议绝不退回源码，新增外层字段也不能改变这个分类。"""
    return isinstance(value, dict) and bool(
        value.keys() & _INTERNAL_FIELDS or (value and value.keys() <= REPLY_FIELDS))


_block_start = re.compile(r"^ {0,3}(?:(?P<fence>`{3,}|~{3,})(?P<lang>[^\n]*)|(?P<document>[{\[]))", re.M)
_paragraph_after_component = re.compile(
    r"\r?\n[ \t]*\r?\n(?= {0,3}(?:[^\W\d_]|#{1,6}[ \t]|[-*+>][ \t]|\d+[.)][ \t]|\{\s*\"components?\"\s*:))"
)
LITERAL_REQUEST = re.compile(
    r"(?:输出|生成|给出|给我|展示|写出|返回|原样|原封不动|直接用|用|以).{0,12}(?:JSON|代码块|源码)"
    r"|(?:JSON|代码块).{0,8}(?:示例|样例|文档|格式输出|格式返回)", re.I
)


def _wire_blocks(text, *, issues=None):
    """只识别独立的展示对象；跳过普通文档的内部对象及带语言标记的源代码块。"""
    consumed = 0
    for match in _block_start.finditer(text):
        if match.start() < consumed:
            continue
        start, end = match.start(), len(text)
        fence = match["fence"]
        if fence:
            closing = re.compile(r"^ {0,3}" + re.escape(fence[0]) + "{" + str(len(fence)) + r",}[ \t\r]*$", re.M)
            close = closing.search(text, match.end())
            consumed = close.end() if close else end
            if match["lang"].strip().lower() not in ("", "json"):
                continue
            payload = text[match.end():close.start() if close else end].strip()
            end = consumed
        else:
            payload = text[match.start("document"):]
        try:
            value, stop = _decoder.raw_decode(payload)
        except (ValueError, RecursionError) as error:
            # 个别网关交付残缺的组件；完整的 body 仍可独立阅读。
            prefix = re.match(r'^\{\s*"(body|tail|components?|memory_sources|answer_page)"\s*:\s*', payload)
            partial_key = re.fullmatch(r'\{\s*"([a-z_]+)"?\s*', payload)
            if prefix or (partial_key and any(k.startswith(partial_key[1]) for k in REPLY_FIELDS)):
                body = None
                if prefix and prefix[1] == "body":
                    try:
                        body, _ = _decoder.raw_decode(payload, prefix.end())
                    except (ValueError, RecursionError):
                        body = None
                if prefix and prefix[1] in ("component", "components"):
                    if issues is not None:
                        issues.append("面板 JSON 不完整")
                    # 裸组件与下一段正文以空行分隔。只在 JSON 解码失败后恢复，
                    # 围栏内的内容仍以关闭围栏为边界。
                    error_line = payload.rfind("\n", 0, getattr(error, "pos", len(payload))) + 1
                    boundary = None if fence else next(
                        (separator for separator in _paragraph_after_component.finditer(payload)
                         if separator.end() >= error_line),
                        None,
                    )
                    if boundary:
                        end = match.start("document") + boundary.end()
                        body = PANEL_UNAVAILABLE
                consumed = end
                yield {"body": body}, start, end
            continue
        if not fence:
            end = match.start("document") + stop
            consumed = end
        if is_reply_envelope(value):
            # 同行多余的分隔符属于内部封装，不属于自然语言正文。
            if not fence:
                suffix = re.match(r"[ \t]*[,;}]+[ \t]*(?=\r?$)", text[end:], re.M)
                if suffix:
                    end += suffix.end()
                    consumed = end
            yield value, start, end


_surrogates = re.compile("[\ud800-\udfff]")


def readable_unicode(text):
    return _surrogates.sub("�", text)


def accepted(candidates, *, issues=None, rejected=None):
    """按登记表校验并按上限收敛；同一条回复只保留一个面板。"""
    parts = []
    for candidate in candidates:
        if len(parts) >= MAX_COMPONENTS:
            break
        part = normalized_component(candidate, issues=issues)
        if part is None:
            if rejected is not None and isinstance(candidate, dict) and candidate.get("type") in ("panel", "web_visual"):
                rejected.append(candidate)
            continue
        if part["state"] and sum(
            1 for kept in parts if kept["state"]
        ) >= MAX_PANELS:
            continue
        parts.append(part)
    return parts


def merged(parts, cards):
    """把新到组件并入已有列表：上限与面板唯一性对两侧都生效。"""
    kept = list(parts)
    for card in cards:
        if len(kept) >= MAX_COMPONENTS:
            break
        if card["state"] and sum(
            1 for item in kept if item["state"]
        ) >= MAX_PANELS:
            continue
        kept.append(card)
    return kept


def joined_sections(sections):
    return "\n\n".join(dict.fromkeys(section for section in sections if section))


def place(cards, sections):
    position = len(joined_sections(sections))
    return [{**card, "after": position} for card in cards]


def map_text(body, parts, transform):
    """对文字段落执行资源链接转换，同时重定位穿插在它们之间的面板。"""
    result, cards, start, length = [], [], 0, 0
    for part in parts:
        if "after" not in part:
            cards.append(part)
            continue
        end = part["after"]
        segment = transform(body[start:end])
        result.append(segment)
        length += len(segment)
        cards.append({**part, "after": length})
        start = end
    result.append(transform(body[start:]))
    return "".join(result), cards


def reply_page_declaration(value):
    """Keep a validated panel envelope and its page declaration in one turn."""
    if not isinstance(value, dict):
        return ""
    # Local import: answer_page also uses the literal-request rules above.
    from .answer_page import join_page_declaration

    text, _ = join_page_declaration(value, "", [])
    return text.strip()


def parse_reply(raw, question="", *, issues=None, offered=None, rejected=None):
    raw = readable_unicode(raw)
    if LITERAL_REQUEST.search(question):
        return raw, [], []
    text = raw.strip("\r\n\t \ufeff")
    sections, parts, sources = [], [], []
    end = 0
    for value, start, stop in _wire_blocks(text, issues=issues):
        sections.append(text[end:start].strip())
        end = stop
        candidates = value.get("components", [value.get("component")])
        if offered is not None and isinstance(candidates, list):
            offered.extend(candidate for candidate in candidates[:MAX_COMPONENTS]
                           if isinstance(candidate, dict) and candidate.get("type") == "panel")
        failed = [] if rejected is not None else None
        fresh = (
            accepted(candidates[:MAX_COMPONENTS - len(parts)], issues=issues, rejected=failed)
            if isinstance(candidates, list) else []
        )
        body = value.get("body")
        body = body.strip() if isinstance(body, str) else ""
        sections.extend((body, reply_page_declaration(value.get("answer_page"))))
        if failed:
            rejected.extend((len(joined_sections(sections)), candidate) for candidate in failed)
        parts = merged(parts, place(fresh, sections))
        tail = value.get("tail")
        if isinstance(tail, str):
            sections.append(tail.strip())
        ids = value.get("memory_sources")
        if isinstance(ids, list):
            sources.extend(i for i in ids if type(i) is int)
    if not end:
        return raw, [], []
    sections.append(text[end:].strip())
    # 多个文本块可能重复结论。各块按原顺序展示，共用整条回复的组件上限。
    body = joined_sections(sections)
    if not body and not parts:
        raise UserError("模型返回的回复格式不完整，请重试。")
    # JSONDecoder 接受孤立的代理码；传输与 SQLite 都要求合法的 UTF-8。
    body = readable_unicode(body)
    if parts and re.search(r"\\u[dD][89a-fA-F]", text):
        encoded = json.dumps(parts, ensure_ascii=False)
        if _surrogates.search(encoded):
            parts = json.loads(readable_unicode(encoded))
    return body, parts, list(dict.fromkeys(sources))


PANEL_UNAVAILABLE = "所需的图形或控件未完整生成。"
INTERACTIVE_PANEL_UNAVAILABLE = "交互面板未完整生成。"
_PANEL_REFERENCE = re.compile(
    r"(?:下面|下方|上面|上方|这[条个]|本条|此条).{0,12}(?:面板|滑[杆块条]|控件|图表|折线图|柱状图|流程图|这张图)|"
    r"(?:面板|滑[杆块条]|控件).{0,12}(?:在这|可以|可直接|见下|如下|拖动|拖拽)|"
    r"(?:可以|可直接|请|试着|先|再|把|通过|拖动时).{0,16}(?:拖动|拖拽|滑[杆块条])|"
    r"(?:把|将).{1,24}(?:往[左右](?:拉|拖)|拉到|拖到)|怎么看这张图|看下图"
)


_MISSING_GUIDE = re.compile(
    r"(?m)^\s*(?:看这张图时|阅读这张图时|读图时|如图所示|参见下图|看下图)[^。！？；\n]*[：:。！？；]?[ \t]*\n?"
)


def replace_missing_visual(body, parts, sources, at, replacement, *, corrected=None):
    """在失败块原位置插入结果，保留其它有效块和独立正文。"""
    if corrected is not None:
        placed = sorted([*parts, {**corrected, "after":at}], key=lambda part: part["after"])
        return wire_with_components(body, placed, sources)
    # 引导句只能清理缺失块之后、下一个有效块之前的紧邻正文。
    boundary = min((part["after"] for part in parts if part["after"] > at), default=len(body))
    tail = body[at:boundary]
    trimmed = tail.lstrip()
    cleaned = _MISSING_GUIDE.sub("", trimmed, count=1) if _MISSING_GUIDE.match(trimmed) else trimmed
    offset = max(0, at)
    chunks = [body[:offset].rstrip(), replacement, cleaned.strip()]
    prefix = "\n\n".join(chunk for chunk in chunks if chunk)
    new_body = prefix + body[boundary:]
    delta = len(prefix) - boundary
    placed = [{**part, "after":part["after"] + delta} if part["after"] > at else part for part in parts]
    return wire_with_components(new_body, placed, sources)


def wire_with_components(body, parts, sources, *, transform_text=None):
    # 仍沿用最终回复协议，业务持久化、资源引用和历史回看无需新通道。
    def section(text):
        return (transform_text(text) if transform_text is not None else text).strip()

    out, start = [], 0
    for part in parts:
        end = part["after"]
        out.extend([section(body[start:end]), example_json({"component": {
            key:value for key,value in part.items() if key != "after"}})])
        start = end
    out.append(section(body[start:]))
    if sources:
        out.append(example_json({"memory_sources":sources}))
    return "\n\n".join(filter(None,out))


def panel_fallback(body, parts, sources, *, interactive):
    """去掉失效的操作说明，保留可独立阅读的正文。"""
    def clean(text):
        paragraphs = []
        for paragraph in text.split("\n\n"):
            sentences = re.split(r"(?<=[。！？；])|(?<=\n)", paragraph)
            readable = "".join(sentence for sentence in sentences if not _PANEL_REFERENCE.search(sentence) and not _MISSING_GUIDE.match(sentence)).strip()
            if readable:
                paragraphs.append(readable)
        return joined_sections(paragraphs)

    note = INTERACTIVE_PANEL_UNAVAILABLE if interactive else PANEL_UNAVAILABLE
    # 用原协议重组已验证的图块，保留它们在正文中的相对顺序。
    blocks = [note]
    start = 0
    for part in parts:
        end = part["after"]
        component = {key: value for key, value in part.items() if key != "after"}
        blocks.append(clean(body[start:end]))
        blocks.append(example_json({"component": component}))
        start = end
    blocks.append(clean(body[start:]))
    if sources:
        blocks.append(example_json({"memory_sources": sources}))
    return "\n\n".join(filter(None, blocks))


def references_panel(body):
    return any(note in body for note in (PANEL_UNAVAILABLE, INTERACTIVE_PANEL_UNAVAILABLE)) or bool(
        _PANEL_REFERENCE.search(body)
    )


def references_controls(body):
    return INTERACTIVE_PANEL_UNAVAILABLE in body or bool(
        _PANEL_REFERENCE.search(body) and re.search(r"拖动|拖拽|滑[杆块条]", body)
    )


def unpack_reply(raw):
    body, components, _ = parse_reply(raw)
    return body, components
