"""使用固定数据契约验证声明式面板图表，不接受渲染器配置。"""

import json

KINDS = ("line", "bar", "area", "scatter", "pie", "ring", "mixed", "histogram", "heatmap", "boxplot")
SOURCES = {"values", "points", "samples", "cells", "boxes"}
# 数值交给双精度浏览器和坐标运算；限制极端双精度尺度，防止坐标跨度溢出。
NUMBER = {"type": "number", "minimum": -1e150, "maximum": 1e150}
VALUE = {**NUMBER, "type": ["number", "null"]}
INDEX = {"type": "integer", "minimum": 0}


def _list(item, minimum, maximum):
    return {"type": "array", "items": item, "minItems": minimum, "maxItems": maximum}


def _tuple(*items):
    return _list(list(items), len(items), len(items))


def chart_properties(sequence, text, short):
    axis = {
        "type": "object",
        "additionalProperties": False,
        "required": ["label"],
        "properties": {"label": text(60), "unit": short(24)},
    }
    return {
        "kind": {"enum": list(KINDS)},
        "title": short(60),
        "x": axis,
        "y": axis,
        "legend": {"type": "boolean"},
        "stack": {"type": "boolean"},
        "horizontal": {"type": "boolean"},
        "categories": _list(text(40), 2, 24),
        "yCategories": _list(text(40), 2, 24),
        "binCount": {"type": "integer", "minimum": 2, "maximum": 30},
        "series": _list({
            "type": "object",
            "additionalProperties": False,
            "required": ["label"],
            "properties": {
                "label": text(60),
                "unit": short(24),
                "kind": {"enum": ["line", "bar"]},
                "values": {"oneOf": [_list(VALUE, 2, 24), sequence]},
                "points": _list(_tuple(NUMBER, VALUE), 2, 120),
                "samples": _list(NUMBER, 1, 240),
                "cells": _list(_tuple(INDEX, INDEX, VALUE), 1, 240),
                "boxes": _list(_tuple(NUMBER, NUMBER, NUMBER, NUMBER, NUMBER), 2, 24),
            },
        }, 1, 4),
        "select": {"enum": ["point", "series"]},
    }


def chart_ok(node):
    """在结构校验之后阻止混用不同口径、重复坐标及无数据的图表。"""
    kind, series = node["kind"], node["series"]
    x = node.get("categories", [])
    y = node.get("yCategories", [])
    if len({item["label"] for item in series}) != len(series):
        return False
    if len(set(x)) != len(x) or len(set(y)) != len(y):
        return False
    if node.get("stack") and kind not in {"bar", "area"}:
        return False
    if node.get("horizontal") and kind != "bar":
        return False
    if "binCount" in node and kind != "histogram":
        return False
    if bool(y) != (kind == "heatmap"):
        return False
    if any("kind" in item for item in series) and kind != "mixed":
        return False

    selected = [SOURCES.intersection(item) for item in series]
    if any(len(fields) != 1 for fields in selected) or any(fields != selected[0] for fields in selected[1:]):
        return False
    source = next(iter(selected[0]))
    # 共用一个数值轴时，系列须使用同一单位。其他图型本身只能有一条系列。
    units = {item["unit"] for item in series if item.get("unit")}
    y_unit = node.get("y", {}).get("unit")
    if len(units) > 1 or (y_unit and units and units != {y_unit}):
        return False

    if kind == "boxplot":
        return (source == "boxes" and bool(x) and len(series) == 1
                and len(series[0]["boxes"]) == len(x)
                and all(all(a <= b for a, b in zip(box, box[1:])) for box in series[0]["boxes"]))
    if kind == "histogram":
        return source == "samples" and not x and len(series) == 1
    if kind == "heatmap":
        if source != "cells" or not x or len(series) != 1:
            return False
        cells = series[0]["cells"]
        return (all(column < len(x) and row < len(y) for column, row, _ in cells)
                and len({(column, row) for column, row, _ in cells}) == len(cells)
                and any(value is not None for _, _, value in cells))
    if source == "points":
        if kind not in {"line", "area", "scatter"} or x or node.get("stack"):
            return False
        if kind == "scatter":
            return all(all(point[1] is not None for point in item["points"]) for item in series)
        return all(
            any(point[1] is not None for point in item["points"])
            and all(a[0] < b[0] for a, b in zip(item["points"], item["points"][1:]))
            for item in series
        )
    if kind == "scatter" or source != "values":
        return False

    values = [item["values"] for item in series]
    if kind == "mixed" and {item.get("kind") for item in series} != {"bar", "line"}:
        return False
    if all(isinstance(value, list) for value in values):
        if not x or any(len(value) != len(x) for value in values):
            return False
        if kind in {"pie", "ring"}:
            return (len(series) == 1
                    and all(value is None or value >= 0 for value in values[0])
                    and any(value is not None and value > 0 for value in values[0]))
        return any(value is not None for group in values for value in group)
    if kind in {"pie", "ring", "mixed"} or x or not all(isinstance(value, dict) for value in values):
        return False
    bounds = {(item["each"], item["from"], item["step"], json.dumps(item["to"], sort_keys=True))
              for item in values}
    return len(bounds) == 1
