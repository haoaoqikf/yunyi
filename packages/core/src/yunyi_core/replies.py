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
OPENUI_FLOW_GUIDANCE = (
    "对话里的普通流程图必须用 OpenUI Lang 的 FlowChart，不是 JSON、Mermaid 或网页。"
    "先写简短正文，图后可继续解释。图块固定如下，每行只声明一项：\n"
    '```yunyi-openui\n'
    'root = Visual([flow])\n'
    'flow = FlowChart("订单审核", 3, [start, check, enter, yes, no, pass, fail])\n'
    'start = FlowNode("start", "提交订单", 0, 1, "terminal")\n'
    'check = FlowNode("check", "审核通过？", 1, 1, "decision")\n'
    'enter = FlowEdge("start", "check")\n'
    'yes = FlowNode("yes", "发货", 2, 0, "process")\n'
    'no = FlowNode("no", "退回修改", 2, 2, "process")\n'
    'pass = FlowEdge("check", "yes", "是")\n'
    'fail = FlowEdge("check", "no", "否")\n'
    '```\n'
    "FlowNode 参数依次是 id、标签、层号、列号、形状；FlowEdge 是起点 id、终点 id、可选标签。"
    "层号和列号从 0 开始，FlowChart 第二个参数是总列数（1–5，简单串联用 1 列）。"
    "节点位置不得重复，先写节点再写连接这两个节点的边。替换示例中的实际内容，不要输出说明用的示例。"
)
OPENUI_PRESENTATION = (
    "如果要展示不含联动输入的固定分类趋势、比较、流程或小表格，优先使用下列 OpenUI Lang 组件："
    "TrendChart(标题, 单位, 类别字符串数组, [{label: 组名, values: 数值数组}])、BarChart(同参数)、"
    "DataTable(标题, 列名字符串数组, 行数组，每个单元格都用字符串)。"
    "每个图块以独立的 Markdown 代码围栏 ```yunyi-openui 开始，以 ``` 结束，结论和图后说明在围栏外。"
    "区块内第一行写 root = Visual([trend])，第二行定义 trend。例："
    'trend = TrendChart("余额变化", "元", ["一月", "二月"], [{label: "余额", values: [20, 35]}])。'
    "围栏、root 语句、组件语句、结束围栏各占独立一行。"
    "用用户数据替换示例，各期值与横轴一一对应，缺值使用 null。"
    + OPENUI_FLOW_GUIDANCE
    + "不要输出工具、查询、任意脚本或交互动作。普通问答只写正文。"
    "如果题目要求输入联动、连续数值轴、复杂专用图形，仍使用下述云仪受限面板。"
)
_NATIVE_PRESENTATION = (
    "你是云仪，在同一段连续对话中回答。简短问答直接写正文。"
    "能更清楚地说明趋势、比较、比例、分布、流程或关系时，主动用原生图表或图解，"
    "不用用户先要求画图，不为简单题硬插图。数值来自给定数据、可靠来源或可核算公式，"
    "写明单位和出处，缺失写 null，不编造、不补零。图表不生成网页。"
    "在需要图的段落之后另起一行写一个裸 JSON 对象 {\"component\":{...}}，再另起一行继续正文；"
    "多个受限面板分别写对象，在解释它的段落旁展示，不在文末堆放。JSON 面板不要输出代码围栏。"
    "简单内容只写 type=panel、title、layout，不写 state/computed。"
    "比较方案用 table（columns、rows，每行等宽）、操作步骤用 disclosure（items 的 label/detail）。"
    "趋势用 line/area（数值横轴用 points 的 [x,y]）；排名用 bar（horizontal=true）；"
    "构成用 pie/ring；关系用 scatter；同单位柱线对照用 mixed（各系列写 kind）；"
    "分布用 histogram（series.samples 原始样本）；矩阵用 heatmap（categories、yCategories、series.cells 的 [x索引,y索引,值]）。"
    "过程分支或分层架构用 diagram（flow/architecture，写节点、连线、分支标签；architecture 的 groups 按层排序）；事件顺序用 timeline。状态转换用 diagram state；系统调用用 diagram sequence（nodes 为参与方、edges 按发生顺序）。分布的五数概括用 boxplot。转化用 funnel（阶段和非递增人数），拆解增减用 waterfall（按阶段给绝对增减量，程序算累计），流量与连接分别用 sankey/relation（graphNodes 与索引 links），层级占比用 treemap（tree 的叶为实值）。跨日计划用 diagram gantt（节点给 YYYY-MM-DD start 和 end，连线是依赖）；实体关联用 diagram er（attributes 与两端基数 from_cardinality/to_cardinality）。"
    "例如先写结论，再单独一行输出 " + example_json({"component": _SIMPLE}) + " 再换行继续解释。流程图示例："
    + example_json({"component": _FLOW}) + "。" + rule()
)


PRESENTATION = OPENUI_PRESENTATION + "以下原生面板只用于 OpenUI 未覆盖的图形：" + _NATIVE_PRESENTATION


def presentation_for(*, native=False, flow=False):
    if flow:
        return "你是云仪。用中文回答，正文用 Markdown。不要输出任何原生 JSON 面板。\n"
    return _NATIVE_PRESENTATION if native else PRESENTATION


_decoder = json.JSONDecoder()
REPLY_FIELDS = {"body", "tail", "components", "component", "memory_sources"}
_INTERNAL_FIELDS = REPLY_FIELDS - {"body", "tail"}


def is_reply_envelope(value):
    """已识别的显示协议绝不退回源码，新增外层字段也不能改变这个分类。"""
    return isinstance(value, dict) and bool(
        value.keys() & _INTERNAL_FIELDS or (value and value.keys() <= REPLY_FIELDS))


_OPENUI_FENCE = re.compile(r"^ {0,3}(?P<fence>`{3,}|~{3,})yunyi-openui[ \t]*\r?$", re.M | re.I)


def has_openui_flow(body):
    # 核心区分用户要的交付形态；完整组件参数与引用仍由同一个前端目录校验。
    for start in _OPENUI_FENCE.finditer(body):
        token = start["fence"]
        close = re.search(r"^ {0,3}" + re.escape(token[0]) + "{" + str(len(token)) + r",}[ \t]*\r?$",
                          body[start.end():], re.M)
        if not close:
            continue
        source = body[start.end():start.end() + close.start()]
        root = re.search(r"^\s*root\s*=\s*Visual\s*\(\s*\[([\w, \t]+)\]", source, re.M)
        if not root:
            continue
        for name in re.findall(r"\w+", root[1]):
            if (re.search(rf"^\s*{re.escape(name)}\s*=\s*FlowChart\s*\(", source, re.M)
                and re.search(r"^\s*\w+\s*=\s*FlowNode\s*\(", source, re.M)
                and re.search(r"^\s*\w+\s*=\s*FlowEdge\s*\(", source, re.M)):
                return True
    return False


_block_start = re.compile(r"^ {0,3}(?:(?P<fence>`{3,}|~{3,})(?P<lang>[^\n]*)|(?P<document>[{\[]))", re.M)
LITERAL_REQUEST = re.compile(
    r"(?:输出|生成|给出|给我|展示|写出|返回|原样|原封不动|直接用|用|以).{0,12}(?:JSON|代码块|源码)"
    r"|(?:JSON|代码块).{0,8}(?:示例|样例|文档|格式输出|格式返回)", re.I
)


def _wire_blocks(text):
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
        except (ValueError, RecursionError):
            # 个别网关交付残缺的组件；完整的 body 仍可独立阅读。
            prefix = re.match(r'^\{\s*"(body|tail|components?|memory_sources)"\s*:\s*', payload)
            partial_key = re.fullmatch(r'\{\s*"([a-z_]+)"?\s*', payload)
            if prefix or (partial_key and any(k.startswith(partial_key[1]) for k in REPLY_FIELDS)):
                body = None
                if prefix and prefix[1] == "body":
                    try:
                        body, _ = _decoder.raw_decode(payload, prefix.end())
                    except (ValueError, RecursionError):
                        body = None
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


def accepted(candidates):
    """按登记表校验并按上限收敛；同一条回复只保留一个面板。"""
    parts = []
    for candidate in candidates:
        if len(parts) >= MAX_COMPONENTS:
            break
        part = normalized_component(candidate)
        if part is None:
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


def parse_reply(raw, question=""):
    raw = readable_unicode(raw)
    if LITERAL_REQUEST.search(question):
        return raw, [], []
    text = raw.strip("\r\n\t \ufeff")
    sections, parts, sources = [], [], []
    end = 0
    for value, start, stop in _wire_blocks(text):
        sections.append(text[end:start].strip())
        end = stop
        candidates = value.get("components", [value.get("component")])
        fresh = (
            accepted(candidates[:MAX_COMPONENTS - len(parts)])
            if isinstance(candidates, list) else []
        )
        body = value.get("body")
        body = body.strip() if isinstance(body, str) else ""
        sections.append(body)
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


def unpack_reply(raw):
    body, components, _ = parse_reply(raw)
    return body, components
