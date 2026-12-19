"""使用固定数据契约验证声明式面板图表，不接受渲染器配置。"""

import json
import re
from itertools import islice

KINDS = ("line", "bar", "area", "scatter", "pie", "ring", "mixed", "histogram", "heatmap", "boxplot",
         "funnel", "waterfall", "sankey", "relation", "treemap")
SOURCES = {"values", "points", "samples", "cells", "boxes", "links", "tree"}
# 数值交给双精度浏览器和坐标运算；限制极端双精度尺度，防止坐标跨度溢出。
NUMBER = {"type": "number", "minimum": -1e150, "maximum": 1e150}
VALUE = {**NUMBER, "type": ["number", "null"]}
INDEX = {"type": "integer", "minimum": 0}
POSITIVE = {"type": "number", "exclusiveMinimum": 0, "maximum": 1e150}


CHART_PALETTES = ("blue", "orange", "teal", "purple", "neutral", "cool", "warm")
CHART_COLORS = ("blue", "orange", "teal", "purple", "neutral", "green", "red", "yellow", "pink", "gray")
_COLOR_PATTERN = r"^#[0-9A-Fa-f]{6}$"
_COLOR_VALUE = {"anyOf": [{"enum": list(CHART_COLORS)}, {"type": "string", "pattern": _COLOR_PATTERN}]}
_APPEARANCE_ENUMS = {
    "palette": CHART_PALETTES,
    "colorBy": ("uniform", "series", "category"),
    "labels": ("auto", "all", "focus", "none"),
    "density": ("compact", "regular"),
    "lineStyle": ("solid", "dashed", "dotted"),
    "pointShape": ("circle", "square", "diamond"),
    "fill": ("solid", "satin", "light", "medium"),
    "ringSize": ("small", "medium", "large"),
    "colorScale": ("sequential", "diverging"),
}
_APPEARANCE_KINDS = {
    "lineStyle": {"line", "area", "mixed"},
    "pointShape": {"line", "area", "mixed", "scatter"},
    "fill": {"bar", "area", "mixed"},
    "ringSize": {"ring"},
    "colorScale": {"heatmap"},
    "center": {"heatmap"},
    "grid": {"line", "bar", "area", "mixed", "scatter", "histogram", "boxplot", "heatmap", "waterfall"},
}
_RESERVED_COLOR_LABELS = {"__proto__", "constructor", "prototype"}


def chart_appearance_schema():
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            **{key: {"enum": list(values)} for key, values in _APPEARANCE_ENUMS.items()},
            "color": _COLOR_VALUE,
            "colors": {
                "type": "object", "maxProperties": 24,
                "propertyNames": {"minLength": 1, "maxLength": 60, "not": {"enum": sorted(_RESERVED_COLOR_LABELS)}},
                "additionalProperties": _COLOR_VALUE,
            },
            "highlight": {"type": "string", "minLength": 1, "maxLength": 60},
            "legend": {"type": "boolean"},
            "grid": {"type": "boolean"},
            "center": NUMBER,
        },
    }


def _chart_labels(node):
    # The transport may be unvalidated at this point. Only registered data
    # labels are eligible, and malformed branches cannot make style fatal.
    labels = set()
    for key in ("categories", "yCategories", "graphNodes"):
        values = node.get(key)
        if isinstance(values, list):
            labels.update(value for value in values[:32] if isinstance(value, str))
    series = node.get("series")
    todo = []
    if isinstance(series, list):
        for item in series[:4]:
            if not isinstance(item, dict):
                continue
            if isinstance(item.get("label"), str):
                labels.add(item["label"])
            if isinstance(item.get("tree"), list):
                todo.extend(item["tree"][:16])
    for _ in range(96):
        if not todo:
            break
        item = todo.pop()
        if not isinstance(item, dict):
            continue
        if isinstance(item.get("label"), str):
            labels.add(item["label"])
        if isinstance(item.get("children"), list):
            todo.extend(item["children"][:16])
    return labels


def clean_chart_appearance(appearance, node=None):
    """Validate optional intent separately from data; drop only bad style."""
    if not isinstance(appearance, dict):
        return {}
    kind = node.get("kind") if isinstance(node, dict) else None
    kind = kind if isinstance(kind, str) else None
    exact = _chart_labels(node) if kind is not None else None

    def allowed(key):
        return kind is None or key not in _APPEARANCE_KINDS or kind in _APPEARANCE_KINDS[key]

    clean = {key: appearance[key] for key, values in _APPEARANCE_ENUMS.items()
             if allowed(key) and appearance.get(key) in values}

    def color(value):
        if not isinstance(value, str):
            return None
        if value in CHART_COLORS:
            return value
        return value.upper() if re.fullmatch(_COLOR_PATTERN, value) else None

    def label(value):
        return (
            isinstance(value, str) and bool(value.strip()) and len(value) <= 60
            and value not in _RESERVED_COLOR_LABELS and (exact is None or value in exact)
        )

    if tint := color(appearance.get("color")):
        clean["color"] = tint
    entries = appearance.get("colors")
    if isinstance(entries, dict):
        kept = {}
        for key, value in islice(entries.items(), 96):
            if label(key) and (tint := color(value)):
                kept[key] = tint
                if len(kept) >= 24:
                    break
        if kept:
            clean["colors"] = kept
    if label(appearance.get("highlight")):
        clean["highlight"] = appearance["highlight"]
    for key in ("legend", "grid"):
        if allowed(key) and type(appearance.get(key)) is bool:
            clean[key] = appearance[key]
    center = appearance.get("center")
    if allowed("center") and type(center) in (int, float) and -1e150 <= center <= 1e150:
        clean["center"] = center
    return clean


def combine_chart_appearance(shared, explicit, node=None):
    defaults = clean_chart_appearance(shared, node)
    custom = clean_chart_appearance(explicit, node)
    colors = dict(custom.get("colors", {}))
    for key, value in defaults.get("colors", {}).items():
        colors.setdefault(key, value)
    return {**defaults, **custom, **({"colors": dict(list(colors.items())[:24])} if colors else {})}


_BATCH_SWATCHES = ("blue", "teal", "purple", "orange", "neutral", "pink")


def batch_chart_appearance(node, shared, explicit, *, index, count, entities):
    """Give a 3+ figure batch a coherent fallback without overriding intent."""
    chosen = combine_chart_appearance(shared, explicit, node)
    if count < 3 or any(key in chosen for key in ("palette", "color", "colors", "colorBy")):
        return chosen
    # A single series follows one color over time, with distinct colors for
    # distinct figures. Multi-series comparisons preserve entities across
    # figures even when they appear in a different order.
    labels = [item["label"] for item in node.get("series", ())
              if isinstance(item, dict) and isinstance(item.get("label"), str)]
    if len(labels) < 2:
        return {"color": _BATCH_SWATCHES[index % len(_BATCH_SWATCHES)], **chosen}
    for label in labels:
        if label not in entities:
            entities[label] = _BATCH_SWATCHES[len(entities) % len(_BATCH_SWATCHES)]
    colors = {label: entities[label] for label in labels if label not in _RESERVED_COLOR_LABELS}
    return {"colorBy": "series", "colors": colors, **chosen}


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
        "appearance": chart_appearance_schema(),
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
