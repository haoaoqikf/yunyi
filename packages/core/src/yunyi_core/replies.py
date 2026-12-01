"""把模型的展示建议转换为按阅读顺序排列的本地组件。"""

import json
import math
import re

from jsonschema import Draft7Validator

from .errors import UserError
from .protocol import validator

_definitions = validator.schema["definitions"]
_component = Draft7Validator(_definitions["component"])
MAX_COMPONENTS = _definitions["components"]["maxItems"]
ARRAY_LIMITS = {
    name: field["maxItems"]
    for variant in _definitions["component"]["oneOf"]
    for name, field in variant["properties"].items()
    if "maxItems" in field
}
_motion_fields = ("initial_velocity", "acceleration", "duration")
_motion_properties = next(
    variant["properties"] for variant in _definitions["component"]["oneOf"]
    if variant["properties"]["type"]["const"] == "linear_motion"
)
# 协议是数值边界的唯一来源；短提示只把同一约束告诉模型。
_motion_ranges = "、".join(
    f'[{_motion_properties[name]["minimum"]},{_motion_properties[name]["maximum"]}]'
    for name in _motion_fields
)

PRESENTATION = (
    "你是云仪，正在与用户进行同一段连续对话。根据最新问题决定这条回答的形式。"
    "简短追问、定义、单个推荐或明确要求一句话时直接用自然语言回答。"
    "当用户需要执行计划、操作流程时用 steps，权衡多个选项或比较多项数据时用 comparison。"
    "展示随时间或其他连续数值变化的趋势时，若有用户给的测量值、已有记录或能由明确公式和参数可靠计算的点，用 curve。"
    "保留实测数据，在标题或正文标明计算值；资料不足时说明还需哪些量，不编造点、不把缺测当零。"
    "拖动时间或比较加速度时，一维恒加速度实验用"
    '{"type":"linear_motion","title":"小车","initial_velocity":3,"acceleration":-1,"duration":6}。'
    "起点为零、向右为正；参数单位依次为m/s、m/s²、s，"
    f"范围依次为{_motion_ranges}；遵循题设，示例须说明。"
    "每日待处理 PR 数量由应用直接绘图，不重复生成该统计图。"
    "同时需要权衡和执行时，在同一条回复中同时提供比较和步骤，顺序与用户的任务相符。"
    "有组件时仅输出一个 JSON 对象，先写 body 正文（独立可读的简短结论），再写有序数组 components，"
    f"可含 1 至 {MAX_COMPONENTS} 个组件。组件内容直接写入字段，省略 Markdown 表格、编号列表和代码围栏。"
    '例如 {"body":"结论","components":[{"type":"comparison","title":"方案比较",'
    '"columns":["选项","差异"],"rows":[["方案一","具体差异"],["方案二","具体差异"]]},'
    '{"type":"steps","title":"执行计划","items":[{"label":"步骤名","detail":"具体做法"}]}]}。'
    "每个组件先写类型、标题以及表头或坐标轴，最后按阅读顺序写条目、数据行或采样点，以便边读边显示。"
    "只需一种时只返回相应组件。步骤最多12项，对比表2至6列、2至20行，每行与表头等宽，单元格统一为字符串。"
    '曲线组件形如 {"type":"curve","title":"测量结果","x_label":"时间","x_unit":"s",'
    '"y_label":"距离","y_unit":"m","points":[[0,0],[0.5,1.2]]}。'
    "points 含2至60个[x,y]数值对，x严格递增；无量纲的单位写空字符串。有读图步骤或对比时可在曲线后继续加相应组件。"
)


def normalized_component(part):
    if not isinstance(part, dict) or any(
        isinstance(part.get(name), list) and len(part[name]) > limit
        for name, limit in ARRAY_LIMITS.items()
    ):
        return None
    # 有些模型用 JSON 数字表示时长等数值。桌面表格按字符串显示和排序。
    if part.get("type") == "comparison":
        rows = part.get("rows")
        if isinstance(rows, list) and all(isinstance(row, list) for row in rows):
            part = {
                **part,
                "rows": [
                    [
                        str(cell) if type(cell) is int or
                        (type(cell) is float and math.isfinite(cell)) else cell
                        for cell in row
                    ]
                    for row in rows
                ],
            }
    if not _component.is_valid(part):
        return None
    if part["type"] == "linear_motion" and any(
        not math.isfinite(part[key]) for key in _motion_fields
    ):
        return None
    if part["type"] == "comparison" and any(
        len(row) != len(part["columns"]) for row in part["rows"]
    ):
        return None
    if part["type"] == "curve":
        points = part["points"]
        # JSONDecoder 接受 NaN 和无穷值，桌面使用双精度，超出安全范围的整数会失去原始读数。
        if any(
            (abs(value) > 2**53 - 1 if type(value) is int else not math.isfinite(value))
            for point in points for value in point
        ):
            return None
        if any(left[0] >= right[0] for left, right in zip(points, points[1:])):
            return None
    return part


_decoder = json.JSONDecoder()
REPLY_FIELDS = {"body", "components", "component", "memory_sources"}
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
            prefix = re.match(r'^\{\s*"(body|components?|memory_sources)"\s*:\s*', payload)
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
        if fence:
            if payload[stop:].strip():
                continue
        else:
            end = match.start("document") + stop
            consumed = end
            if text[end:].lstrip(" \t").startswith((",", ";", "}")):
                continue
        if isinstance(value, dict) and value and value.keys() <= REPLY_FIELDS:
            yield value, start, end


_surrogates = re.compile("[\ud800-\udfff]")


def readable_unicode(text):
    return _surrogates.sub("�", text)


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
        valid = []
        if isinstance(candidates, list):
            valid = [
                part for candidate in candidates[:MAX_COMPONENTS]
                if (part := normalized_component(candidate)) is not None
            ][:MAX_COMPONENTS - len(parts)]
        parts.extend(valid)
        body = value.get("body")
        body = body.strip() if isinstance(body, str) else ""
        sections.append(body or "、".join(part["title"] for part in valid))
        ids = value.get("memory_sources")
        if isinstance(ids, list):
            sources.extend(i for i in ids if type(i) is int)
    if not end:
        return raw, [], []
    sections.append(text[end:].strip())
    # 多个文本块可能重复结论。各块按原顺序展示，共用整条回复的组件上限。
    body = "\n\n".join(dict.fromkeys(section for section in sections if section))
    if not body:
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
