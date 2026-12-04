"""统一回复组件：模型只提交声明式面板，历史格式仅在读取时投影。"""

import json
import re
from collections import Counter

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


def normalized_component(part, *, max_chars=panels.MAX_CHARS):
    if not isinstance(part, dict) or part.get("type") != "panel":
        return None
    compiled = panels.prepare_panel(part, max_chars=max_chars)
    return compiled if _VALIDATOR.is_valid(compiled) and panels.check_panel(compiled, max_chars=max_chars) else None


def history_panel(part):
    """只用于可信的已保存历史，不接受旧模型输出，不改 SQLite 原记录。"""
    if not isinstance(part, dict):
        return None
    kind = part.get("type")
    if kind == "panel":
        return part
    title = part.get("title")
    if not isinstance(title, str):
        return None
    if kind == "steps":
        layout = {"type": "disclosure", "items": part.get("items", [])}
    elif kind == "comparison":
        layout = {"type": "table", "title": title[:120], "columns": part.get("columns", []), "rows": part.get("rows", [])}
    elif kind in ("bar", "curve"):
        layout = {
            "type": "chart", "kind": "line" if kind == "curve" else "bar", "select": "point",
            "x": {"label": part.get("x_label", "")[:60], "unit": part.get("x_unit", "")[:24]},
            "y": {"label": part.get("y_label", "")[:60], "unit": part.get("y_unit", "")[:24]},
            "series": [{"label": part.get("y_label", "")[:60], "unit": part.get("y_unit", "")[:24]}],
        }
        if kind == "bar":
            labels = part.get("categories", [])
            if not isinstance(labels, list) or not all(isinstance(label, str) for label in labels):
                return None
            repeated = Counter(labels)
            seen = Counter()
            layout["categories"] = []
            for label in labels:
                seen[label] += 1
                distinct = label if repeated[label] == 1 else f"{label[:33]}（{seen[label]}）"
                layout["categories"].append(distinct)
            layout["series"][0]["values"] = part.get("values", [])
        else:
            layout["series"][0]["points"] = part.get("points", [])
    else:
        return None
    return normalized_component({"type": "panel", "title": title, "layout": layout}, max_chars=70_000)


def history_detail(detail, body=""):
    result = dict(detail)
    if "components" not in detail and "component" not in detail and "partial" not in detail:
        return result
    old = detail.get("components") or [detail.get("component")]
    parts = [panel for part in old if (panel := history_panel(part)) is not None]
    result.pop("component", None)
    if parts or "components" in detail:
        # 旧图表回复的出处显示在组件之后；转成阅读位置后不依赖标题做新回复排版。
        legacy_chart = any(isinstance(source, dict) and source.get("type") in ("bar", "curve")
                           for source in old)
        match = legacy_chart and re.search(r"^#{2,4} 统计口径与来源[ \t]*$", body, re.M)
        if match:
            parts = [{**part, "after": part.get("after", match.start())} for part in parts]
        result["components"] = parts[:MAX_COMPONENTS]
    else:
        result.pop("components", None)
    if isinstance(detail.get("partial"), dict):
        result["partial"] = history_detail(detail["partial"], detail["partial"].get("body", ""))
    return result
