"""当前协议的声明式面板校验；不转换旧富内容。"""

import json

from jsonschema import Draft7Validator

from . import panels

MAX_COMPONENTS = 6
_SCHEMA = panels.panel_schema()
_VALIDATOR = Draft7Validator({
    "definitions": {"panelNode": panels.node_definition()}, **_SCHEMA,
})


def example_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def component_definition():
    return _SCHEMA


def panel_node_definition():
    return panels.node_definition()


def components_definition():
    return {"type": "array", "maxItems": MAX_COMPONENTS, "items": {"$ref": "#/definitions/component"}}


def normalized_component(part, *, max_chars=panels.MAX_CHARS, issues=None):
    if not isinstance(part, dict) or part.get("type") != "panel":
        return None
    compiled = panels.prepare_panel(part, max_chars=max_chars, issues=issues)
    return compiled if _VALIDATOR.is_valid(compiled) and panels.check_panel(compiled, max_chars=max_chars) else None


def current_detail(detail):
    """读取当前面板，过时的富内容只保留原消息正文，不写回数据库。"""
    result = {**detail}
    result.pop("component", None)
    result.pop("chart", None)
    result.pop("table_context", None)  # bounded model context is not a view payload
    result.pop("retry_partial", None)  # recovery state is not the live reply
    if "components" in detail:
        records = detail["components"]
        result["components"] = [
            panel for panel in records[:MAX_COMPONENTS]
            if isinstance(panel, dict) and _VALIDATOR.is_valid(panel)
        ] if isinstance(records, list) else []
        if not isinstance(records, list) or len(result["components"]) != len(records):
            result.pop("answer_page", None)
    if isinstance(detail.get("partial"), dict):
        result["partial"] = current_detail(detail["partial"])
    return result
