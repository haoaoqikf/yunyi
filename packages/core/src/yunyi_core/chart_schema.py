"""使用固定数据契约验证声明式面板图表，不接受渲染器配置。"""

import json

KINDS = ("line", "bar", "area", "scatter", "pie", "ring", "mixed", "histogram", "heatmap", "boxplot",
         "funnel", "waterfall", "sankey", "relation", "treemap")
SOURCES = {"values", "points", "samples", "cells", "boxes", "links", "tree"}
# 数值交给双精度浏览器和坐标运算；限制极端双精度尺度，防止坐标跨度溢出。
NUMBER = {"type": "number", "minimum": -1e150, "maximum": 1e150}
VALUE = {**NUMBER, "type": ["number", "null"]}
INDEX = {"type": "integer", "minimum": 0}
POSITIVE = {"type": "number", "exclusiveMinimum": 0, "maximum": 1e150}


def _list(item, minimum, maximum):
    return {"type": "array", "items": item, "minItems": minimum, "maxItems": maximum}


def _tuple(*items):
    return _list(list(items), len(items), len(items))


def _tree(text, depth=1):
    properties = {"label": text(32), "value": POSITIVE}
    if depth < 4:
        properties["children"] = _list(_tree(text, depth + 1), 1, 16)
    return {
        "type": "object", "required": ["label"], "additionalProperties": False,
        "properties": properties,
    }


def _acyclic(count, links):
    outgoing = [[] for _ in range(count)]
    incoming = [0] * count
    for source, target, _ in links:
        outgoing[source].append(target)
        incoming[target] += 1
    queue = [index for index in range(count) if incoming[index] == 0]
    visited = 0
    while queue:
        node = queue.pop()
        visited += 1
        for target in outgoing[node]:
            incoming[target] -= 1
            if incoming[target] == 0:
                queue.append(target)
    return visited == count


def _valid_tree(tree, maximum=96):
    count = 0
    pending = [tree]
    while pending:
        siblings = pending.pop()
        count += len(siblings)
        if count > maximum or len({item["label"] for item in siblings}) != len(siblings):
            return False
        for item in siblings:
            if ("children" in item) == ("value" in item):
                return False
            if "children" in item:
                pending.append(item["children"])
    return True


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
        "palette": {"enum": ["blue", "orange", "teal", "purple"]},
        "highlight": {"type": "integer", "minimum": 0, "maximum": 23},
        "categories": _list(text(40), 2, 24),
        "yCategories": _list(text(40), 2, 24),
        "graphNodes": _list(text(32), 2, 32),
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
                "links": _list(_tuple(INDEX, INDEX, POSITIVE), 1, 96),
                "tree": _list(_tree(text), 1, 16),
            },
        }, 1, 4),
        "select": {"enum": ["point", "series"]},
    }


def chart_ok(node):
    """在结构校验之后阻止混用不同口径、重复坐标及无数据的图表。"""
    kind, series = node["kind"], node["series"]
    x = node.get("categories", [])
    y = node.get("yCategories", [])
    graph = node.get("graphNodes", [])
    if len({item["label"] for item in series}) != len(series):
        return False
    if len(set(x)) != len(x) or len(set(y)) != len(y):
        return False
    if node.get("stack") and kind not in {"bar", "area"}:
        return False
    if (node.get("horizontal") or "palette" in node or "highlight" in node) and kind != "bar":
        return False
    if "binCount" in node and kind != "histogram":
        return False
    if bool(graph) != (kind in {"sankey", "relation"}) or len(set(graph)) != len(graph):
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
    # Only an explicit axis unit applies to every series. A unit declared on
    # just one series must not label (or stack with) an unspecified measure.
    if not y_unit and units and any(not item.get("unit") for item in series):
        return False

    if kind in {"sankey", "relation"}:
        if source != "links" or x or len(series) != 1:
            return False
        links = series[0]["links"]
        pairs = {(a, b) for a, b, _ in links}
        if len(pairs) != len(links) or any(a >= len(graph) or b >= len(graph) or a == b for a, b in pairs):
            return False
        # 未关联的节点容易被误读为零流量；必须显式参与至少一条关系。
        if {i for pair in pairs for i in pair} != set(range(len(graph))):
            return False
        return kind == "relation" or _acyclic(len(graph), links)
    if kind == "treemap":
        return source == "tree" and not x and len(series) == 1 and _valid_tree(series[0]["tree"])
    if kind in {"funnel", "waterfall"}:
        if source != "values" or not x or len(series) != 1:
            return False
        values = series[0]["values"]
        if (not isinstance(values, list) or len(values) != len(x)
                or any(value is None for value in values)):
            return False
        return (kind == "waterfall"
                or (values[0] > 0 and values[-1] >= 0 and all(a >= b for a, b in zip(values, values[1:]))))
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
    if "highlight" in node and (
        len(values) != 1 or not isinstance(values[0], list)
        or node["highlight"] >= len(values[0]) or values[0][node["highlight"]] is None
    ):
        return False
    if all(isinstance(value, list) for value in values):
        if not x or any(len(value) != len(x) for value in values):
            return False
        if kind in {"pie", "ring"}:
            return (len(series) == 1
                    and all(value is None or value >= 0 for value in values[0])
                    and any(value is not None and value > 0 for value in values[0]))
        return kind == "bar" or any(value is not None for group in values for value in group)
    if kind in {"pie", "ring", "mixed"} or x or not all(isinstance(value, dict) for value in values):
        return False
    bounds = {(item["each"], item["from"], item["step"], json.dumps(item["to"], sort_keys=True))
              for item in values}
    return len(bounds) == 1
