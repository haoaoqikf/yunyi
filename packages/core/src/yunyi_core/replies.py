"""把模型的展示建议转换为按阅读顺序排列的本地组件。"""

import json
import re

from .components import (
    ARRAY_LIMITS,
    BY_TYPE,
    COMPONENTS,
    MAX_COMPONENTS,
    example_json,
    normalized_component,
)
from .errors import UserError
from .panels import MAX_PANELS

__all__ = [
    "ARRAY_LIMITS",
    "MAX_COMPONENTS",
    "PRESENTATION",
    "REPLY_FIELDS",
    "accepted",
    "merged",
    "normalized_component",
    "parse_reply",
    "readable_unicode",
    "unpack_reply",
]

# 提示词里的组件规则、示例与校验同出一张登记表：改一处不会漏掉另一处。
_COMBINED_EXAMPLE = example_json(
    [BY_TYPE["steps"].example, BY_TYPE["comparison"].example]
)
_EXAMPLE_LINES = "".join(
    f"{spec.type} 如 {example_json(spec.example)}；"
    for spec in COMPONENTS
    if spec.type in ("curve", "bar", "panel")
)

PRESENTATION = (
    "你是云仪，正在与用户进行同一段连续对话。根据最新问题决定这条回答的形式。"
    "简短追问、定义、单个推荐或明确要求一句话时直接用自然语言回答。"
    + "".join(spec.rule for spec in COMPONENTS)
    + "同时需要权衡和执行时，按任务顺序同时给出比较和步骤。"
    "有组件时只输出一个 JSON 对象：先写 body 简短结论，再写有序数组 components"
    f"（1 至 {MAX_COMPONENTS} 个）；字段直接写入，省略 Markdown 表格、编号列表和代码围栏。"
    '例如 {"body":"结论","components":' + _COMBINED_EXAMPLE + "}。"
    + _EXAMPLE_LINES
    + "组件先写类型、标题与表头或坐标轴，再按阅读顺序写条目或数据，便于边读边显示；"
    "柱状图先写 categories 再写 values。面板先写 state 和 computed，再写 layout："
    "用 vstack 从主图到控件组织节点，补充说明最后放在 note。"
    "只需一种时只返回该组件。"
)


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


def accepted(candidates):
    """按登记表校验并按上限收敛；同一条回复只保留一个面板。"""
    parts = []
    for candidate in candidates:
        if len(parts) >= MAX_COMPONENTS:
            break
        part = normalized_component(candidate)
        if part is None:
            continue
        if part["type"] == "panel" and sum(
            1 for kept in parts if kept["type"] == "panel"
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
        if card["type"] == "panel" and sum(
            1 for item in kept if item["type"] == "panel"
        ) >= MAX_PANELS:
            continue
        kept.append(card)
    return kept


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
        parts = merged(parts, fresh)
        body = value.get("body")
        body = body.strip() if isinstance(body, str) else ""
        sections.append(body or "、".join(part["title"] for part in fresh))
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
