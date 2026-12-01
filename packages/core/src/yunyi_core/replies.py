"""将模型的展示建议限制在本地协议支持的组件内。"""

import json

from jsonschema import Draft7Validator

from .protocol import validator

_component = Draft7Validator(validator.schema["definitions"]["component"])

PRESENTATION = (
    '日常问答直接用自然语言回答。若问题适合分步骤执行或比较多个选项，请仅输出 JSON 对象，'
    'body 为简洁、可独立阅读的结论，component 只选一种：'
    '{"body":"…","component":{"type":"steps","title":"…","items":[{"label":"步骤名","detail":"具体做法"}]}}'
    ' 或 {"body":"…","component":{"type":"comparison","title":"…","columns":["选项","差异"],'
    '"rows":[["方案一","…"],["方案二","…"]]}}。'
    '步骤最多12项，对比表2至6列、2至20行，每行与表头等宽。不要包裹代码围栏。'
)


def unpack_reply(raw):
    text = raw.strip()
    if text.startswith("```json\n") and text.endswith("\n```"):
        text = text[8:-4].strip()
    if not text.startswith("{"):
        return raw, None
    try:
        value = json.loads(text)
    except (ValueError, RecursionError):
        return raw, None
    if not isinstance(value, dict) or "component" not in value:
        return raw, None
    body = value.get("body")
    if not isinstance(body, str) or not body.strip():
        return raw, None
    part = value["component"]
    if not _component.is_valid(part):
        return body.strip(), None
    if part["type"] == "comparison" and any(
        len(row) != len(part["columns"]) for row in part["rows"]
    ):
        return body.strip(), None
    return body.strip(), part
