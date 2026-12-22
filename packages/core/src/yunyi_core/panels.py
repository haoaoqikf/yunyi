"""可交互面板的登记、编译与焦点校验。

面板是回答组件的一种（`type: "panel"`），由模型一次生成：

- `state` 是有界输入，`computed` 是纯函数派生值，`layout` 是节点树，
  `note` 是口径与假设。
- 节点只能来自这里的登记表；每个节点先单独校验，再自底向上裁剪。这样
  一个坏节点只丢自己，整块面板不必陪葬。
- 表达式在这里编成 AST（`expressions.py`），桌面按 AST 求值。核心不参与
  求值，只保证结构与引用成立。

焦点（用户当前查看的参数、读数与选中项）也在这一层校验：回读消息里的
面板声明，确认参数名、范围与选中路径都对得上，才算有效。
"""

import copy
import json
import math
import re

from jsonschema import Draft7Validator
from jsonschema.exceptions import best_match

from . import expressions, panel_controls
from .errors import UserError
from .chart_schema import chart_ok, chart_properties, clean_chart_appearance
from .diagram_schema import DIAGRAM_NODE_FIELDS, DIAGRAM_NODE_REQUIRED, diagram_issue
from .media_nodes import IMAGE_REF, ICON_NAMES, TONES, MEDIA_GUIDANCE, HTML_GUIDANCE
from .text_style import PANEL_TEXT_STYLE_FIELDS, TEXT_STYLE_GUIDANCE, text_style

MAX_PANELS = 1
MAX_NODES = 40
MAX_DEPTH = 6
MAX_CHILDREN = 12
MAX_CHARS = 6000
MAX_STATE = 8
MAX_COMPUTED = 12
MAX_SEQUENCE = 120
MAX_METRICS = 6
MAX_MATRIX_ROWS = 24
MAX_MATRIX_COLUMNS = 24
MAX_MATRIX_CELLS = 200

NAME = {"type": "string", "pattern": "^[a-z][a-z0-9_]{0,23}$"}
_FORMAT = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "style": {"enum": ["number", "percent", "currency", "compact"]},
        "digits": {"type": "integer", "minimum": 0, "maximum": 4},
        "prefix": {"type": "string", "maxLength": 8},
        "suffix": {"type": "string", "maxLength": 8},
    },
}
_EXPR = {
    "type": "object",
    "additionalProperties": False,
    "required": ["expr"],
    "properties": {
        "expr": {"type": "string", "minLength": 1, "maxLength": expressions.MAX_LENGTH},
        "ast": {"type": "array"},
    },
}
_VALUE = {"oneOf": [{"type": "number"}, _EXPR]}


def _text(limit):
    return {"type": "string", "minLength": 1, "maxLength": limit, "pattern": r"\S"}


def _short(limit):
    return {"type": "string", "maxLength": limit}


_STATE_NUMBER = {
    "type": "object",
    "additionalProperties": False,
    "required": ["name", "kind", "label", "default"],
    "properties": {
        "name": NAME,
        "kind": {"const": "number"},
        "label": _text(40),
        "default": {"type": "number"},
        "min": {"type": "number"},
        "max": {"type": "number"},
        "step": {"type": "number", "exclusiveMinimum": 0},
        "unit": _short(12),
        "format": _FORMAT,
    },
}
_STATE_BOOLEAN = {
    "type": "object",
    "additionalProperties": False,
    "required": ["name", "kind", "label", "default"],
    "properties": {
        "name": NAME,
        "kind": {"const": "boolean"},
        "label": _text(40),
        "default": {"type": "boolean"},
    },
}
_STATE_SELECT = {
    "type": "object",
    "additionalProperties": False,
    "required": ["name", "kind", "label", "default", "options"],
    "properties": {
        "name": NAME,
        "kind": {"const": "select"},
        "label": _text(40),
        "default": {"type": "number"},
        "options": {
            "type": "array",
            "minItems": 2,
            "maxItems": 8,
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["value", "label"],
                "properties": {"value": {"type": "number"}, "label": _text(24)},
            },
        },
    },
}
_STATE = {"oneOf": [_STATE_NUMBER, _STATE_BOOLEAN, _STATE_SELECT, *panel_controls.STATES]}
_STATE_VALIDATOR = Draft7Validator(_STATE)

_SEQUENCE = {
    "type": "object",
    "additionalProperties": False,
    "required": ["each", "from", "to", "step", "expr"],
    "properties": {
        "each": NAME,
        "from": {"type": "number"},
        "to": _VALUE,
        "step": {"type": "number", "exclusiveMinimum": 0},
        "expr": {"type": "string", "minLength": 1, "maxLength": expressions.MAX_LENGTH},
        "ast": {"type": "array"},
    },
}

_CHILDREN = {"type": "array", "minItems": 1, "maxItems": MAX_CHILDREN}


def _node(kind, properties, required=()):
    if kind in {"slider","number","select","toggle","input","multi","date","range","button"}:
        properties = {**properties, "size": {"enum": ["sm","md","lg"]},
                      "tone": {"enum": ["neutral","accent"]}}
        if kind in {"multi","select","date"}:
            properties["orientation"] = {"enum": ["horizontal","vertical"]}
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["type", *required],
        "properties": {"type": {"const": kind}, **properties},
    }


NODES = {
    "vstack": _node("vstack", {"children": _CHILDREN}, ("children",)),
    "row": _node("row", {
        "children": _CHILDREN,
        "share": {"type": "integer", "minimum": 5, "maximum": 8},
    }, ("children",)),
    "grid": _node("grid", {
        "children": _CHILDREN,
        "columns": {"type": "integer", "minimum": 2, "maximum": 3},
    }, ("children",)),
    "divider": _node("divider", {}),
    "group": _node("group", {
        "title": _text(60), "children": _CHILDREN,
        "surface": {"enum": ["open", "light", "card"]},
    }, ("title", "children")),
    "text": _node("text", {
        "text": _text(400),
        "bind": NAME,
        **PANEL_TEXT_STYLE_FIELDS,
    }, ("text",)),
    "image": _node("image", {
        "resource": {"type": "string", "pattern": IMAGE_REF},
        "alt": _text(160), "caption": _short(240),
        "size": {"enum": ["sm", "md", "lg", "full"]},
        "aspect": {"enum": ["auto", "square", "landscape", "portrait"]},
        "fit": {"enum": ["contain", "cover"]},
    }, ("resource", "alt")),
    "html": _node("html", {
        "resource": {"type": "string", "pattern": IMAGE_REF},
        "title": _text(80), "summary": _short(300),
        "mode": {"enum": ["interactive", "3d", "audio"]},
        "size": {"enum": ["md", "lg", "full"]},
        "aspect": {"enum": ["auto", "square", "landscape", "portrait"]},
    }, ("resource", "title")),
    "icon": _node("icon", {
        "name": {"enum": list(ICON_NAMES)}, "label": _short(80),
        "size": {"enum": ["xs", "sm", "md", "lg", "xl"]},
        "tone": {"enum": list(TONES)},
    }, ("name",)),
    "metric": _node("metric", {
        "label": _text(40),
        "value": _VALUE,
        "format": _FORMAT,
        "unit": _short(12),
        "tone": {"enum": ["normal", "hero"]},
    }, ("label", "value")),
    "tag": _node("tag", {
        "text": _text(24),
        "tone": {"enum": ["neutral", "positive", "warning"]},
    }, ("text",)),
    "progress": _node("progress", {
        "label": _text(40),
        "value": _VALUE,
        "max": _VALUE,
        "format": _FORMAT,
    }, ("label", "value")),
    "timeline": _node("timeline", {
        "items": {
            "type": "array",
            "minItems": 1,
            "maxItems": 8,
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["label"],
                "properties": {
                    "label": _text(60),
                    "time": _short(24),
                    "detail": _short(120),
                },
            },
        },
        "select": {"enum": ["item"]},
    }, ("items",)),
    "table": _node("table", {
        "title": _short(120),
        "columns": {"type": "array", "minItems": 2, "maxItems": 6, "items": _text(120)},
        "rows": {
            "type": "array",
            "minItems": 2,
            "maxItems": 20,
            "items": {
                "type": "array",
                "minItems": 2,
                "maxItems": 6,
                "items": _text(512),
            },
        },
        "select": {"enum": ["row"]},
        "filters": panel_controls.FILTERS,
    }, ("columns", "rows")),
    "matrix": _node("matrix", {
        "title": _short(120),
        "rows": {"type": "integer", "minimum": 1, "maximum": MAX_MATRIX_ROWS},
        "columns": {"type": "integer", "minimum": 1, "maximum": MAX_MATRIX_COLUMNS},
        "cells": {"type": "array", "minItems": 1, "maxItems": MAX_MATRIX_CELLS,
                  "items": {"type": "array", "minItems": 3, "maxItems": 4,
                            "items": [{"type": "integer", "minimum": 1},
                                      {"type": "integer", "minimum": 1},
                                      _text(24), _text(24)], "additionalItems": False}},
    }, ("rows", "columns", "cells")),
    "chart": _node("chart", {**chart_properties(_SEQUENCE, _text, _short), "filters": panel_controls.FILTERS}, ("kind", "x", "series")),
    "diagram": _node("diagram", DIAGRAM_NODE_FIELDS, DIAGRAM_NODE_REQUIRED),
    "disclosure": _node("disclosure", {
        "items": {"type": "array", "minItems": 1, "maxItems": 12, "items": {
            "type": "object", "additionalProperties": False, "required": ["label", "detail"],
            "properties": {"label": _text(120), "detail": _text(1200)},
        }},
    }, ("items",)),
    "slider": _node("slider", {"bind": NAME}, ("bind",)),
    "number": _node("number", {"bind": NAME}, ("bind",)),
    "select": _node("select", {"bind": NAME, "variant": {"enum": ["dropdown", "radio", "segmented"]}}, ("bind",)),
    "toggle": _node("toggle", {"bind": NAME, "variant": {"enum": ["switch", "checkbox"]}}, ("bind",)),
    "input": _node("input", {"bind": NAME, "variant": {"enum": ["line", "multiline"]}}, ("bind",)),
    "multi": _node("multi", {"bind": NAME}, ("bind",)),
    "date": _node("date", {"bind": NAME}, ("bind",)),
    "range": _node("range", {"bind": NAME}, ("bind",)),
    "button": _node("button", {"label": _text(40), "action": {"enum": ["reset", "apply", "submit"]},
        "variant": {"enum": ["default", "primary", "quiet"]}}, ("label", "action")),
}

CONTAINERS = ("vstack", "row", "grid", "group")
INPUT_KINDS = {"slider": "number", "number": "number", "select": "select",
               "toggle": "boolean", "input": "text", "multi": "multi", "date": "date", "range": "range"}
SHALLOW = {kind: Draft7Validator(spec) for kind, spec in NODES.items()}


def _recursive(spec, kind):
    """把容器节点的 `children` 指向递归定义，用于协议镜像与整体校验。"""
    if kind not in CONTAINERS:
        return spec
    spec = copy.deepcopy(spec)
    spec["properties"]["children"]["items"] = {"$ref": "#/definitions/panelNode"}
    return spec


def node_definition():
    return {"oneOf": [_recursive(spec, kind) for kind, spec in NODES.items()]}


def panel_schema():
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["type", "title", "state", "computed", "layout"],
        "properties": {
            "type": {"const": "panel"},
            "title": _text(120),
            "state": {"type": "array", "maxItems": MAX_STATE, "items": _STATE},
            "computed": {
                "type": "array",
                "maxItems": MAX_COMPUTED,
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["name", "expr"],
                    "properties": {
                        "name": NAME,
                        "expr": {"type": "string", "minLength": 1,
                                 "maxLength": expressions.MAX_LENGTH},
                        "ast": {"type": "array"},
                        "format": _FORMAT,
                    },
                },
            },
            "layout": {"$ref": "#/definitions/panelNode"},
            "note": _short(240),
            "after": {"type": "integer", "minimum": 0},
            "period_binding": {"type": "string", "pattern": "^[0-9a-f]{24}$"},
        },
    }


def example_panel():
    return copy.deepcopy(EXAMPLE)


EXAMPLE = {
    "type": "panel",
    "title": "复利估算",
    "state": [
        {"name": "monthly", "kind": "number", "label": "每月投入", "default": 5000,
         "min": 0, "max": 100000, "step": 100, "unit": "元"},
        {"name": "years", "kind": "number", "label": "投资年限", "default": 20,
         "min": 1, "max": 50, "step": 1, "unit": "年"},
        {"name": "rate", "kind": "number", "label": "年化收益率", "default": 0.08,
         "min": 0, "max": 0.3, "step": 0.005,
         "format": {"style": "percent", "digits": 1}},
    ],
    "computed": [
        {"name": "months", "expr": "years * 12"},
        {"name": "r", "expr": "rate / 12"},
        {"name": "principal", "expr": "monthly * months"},
        {"name": "growth",
         "expr": "if(r == 0, 0, monthly * ((1 + r) ^ months - 1) / r - principal)"},
        {"name": "total", "expr": "principal + growth"},
    ],
    "layout": {
        "type": "vstack",
        "children": [
            {"type": "metric", "label": "预计最终资产", "value": {"expr": "total"},
             "format": {"style": "currency", "digits": 0}, "tone": "hero"},
            {"type": "row", "children": [
                {"type": "metric", "label": "累计本金",
                 "value": {"expr": "principal"}, "format": {"style": "currency"}},
                {"type": "metric", "label": "累计收益",
                 "value": {"expr": "growth"}, "format": {"style": "currency"}},
            ]},
            {"type": "slider", "bind": "monthly"},
            {"type": "slider", "bind": "years"},
            {"type": "slider", "bind": "rate"},
            {"type": "chart", "kind": "area", "x": {"label": "年末", "unit": "年"},
             "legend": True,
             "series": [
                 {"label": "本金", "values": {
                     "each": "year", "from": 1, "to": {"expr": "years"}, "step": 1,
                     "expr": "monthly * year * 12"}},
                 {"label": "收益", "values": {
                     "each": "year", "from": 1, "to": {"expr": "years"}, "step": 1,
                     "expr": "monthly * ((1 + r) ^ (year * 12) - 1) / r"
                             " - monthly * year * 12"}},
             ]},
        ],
    },
    "note": "按月末投入、按月复利估算，未计税费及市场波动。",
}


def rule():
    return (
        "需要用户调参数看结果、比较方案或做模拟时用 panel：title、state（1-3 个有界参数）、"
        'computed（公式）、layout、note（口径与假设）。state 和 computed 都是数组。数值状态示例：'
        '{"name":"years","kind":"number","label":"年限","min":1,"max":30,"step":1,"default":20}。'
        '派生值写 {"name":"months","expr":"years * 12"}。幂用 ^，变量名用小写字母开头。'
        "先让关键读数和结果容易找到，常用参数放在受影响的结果旁，"
        "可嵌套 vstack、row 和 group；双列 row 的 share=5–8 指定首列占 12 份中的几份，"
        "窄窗按节点原顺序堆叠。group 可选 surface=open/light/card。输入用 slider/number/select/toggle "
        '并 bind 参数名；指标和图表用 {"expr":"..."} 引用参数或派生值；'
        "联动序列优先 line/bar/area；静态图按问题选已登记类型，不把流程、矩阵或统计分布换成折线。分类图给 categories 与等长 values，"
        '随时间变化用 {"each":"year","from":1,"to":{"expr":"years"},"step":1,"expr":"..."}。'
        f"一条回答最多一个带输入状态的面板，节点不超过 {MAX_NODES} 个；只写能由参数算出的值，"
        "不写死结果。" + TEXT_STYLE_GUIDANCE + MEDIA_GUIDANCE + HTML_GUIDANCE + panel_controls.GUIDANCE
    )


# ---- 编译 ----


def _finite(value):
    return (type(value) is int and abs(value) <= 2**53 - 1) or (type(value) is float and math.isfinite(value))


def _strip_ast(value):
    if isinstance(value, dict):
        return {k: _strip_ast(v) for k, v in value.items() if k != "ast"}
    if isinstance(value, list):
        return [_strip_ast(v) for v in value]
    return value


def _compile_expression(holder, names):
    """把一个 `{"expr": …}` 编成带 AST 的对象；引用不在范围内时返回 None。"""
    try:
        tree = expressions.parse(holder["expr"])
    except expressions.ExpressionError:
        return None
    if any(name not in names for name in expressions.names(tree)):
        return None
    return {**holder, "ast": tree}


def _compile_values(node, names):
    """编译节点或派生值里的表达式；任一失败返回 None（丢弃所属节点）。

    序列（`each` + `expr`）的循环变量只在该序列自己的表达式里有效，边界
    `to` 在循环外求值，因此不把循环变量放进它的可用名字。
    """
    if isinstance(node, dict):
        if "each" in node and "expr" in node:
            compiled = dict(node)
            for key, value in node.items():
                if key == "expr":
                    continue
                item = _compile_values(value, names)
                if item is None and value is not None:
                    return None
                compiled[key] = item
            loop = names | {node["each"]} if isinstance(node["each"], str) else names
            holder = _compile_expression(node, loop)
            if holder is None:
                return None
            compiled["ast"] = holder["ast"]
            return compiled
        if "expr" in node:
            return _compile_expression(node, names)
        compiled = {}
        for key, value in node.items():
            item = _compile_values(value, names)
            if item is None and value is not None:
                return None
            compiled[key] = item
        return compiled
    if isinstance(node, list):
        compiled = []
        for value in node:
            item = _compile_values(value, names)
            if item is None and value is not None:
                return None
            compiled.append(item)
        return compiled
    return node


def _numbers_finite(node):
    if isinstance(node, dict):
        return all(
            _finite(value) if isinstance(value, (int, float)) and not isinstance(value, bool)
            else _numbers_finite(value)
            for value in node.values()
        )
    if isinstance(node, list):
        return all(
            _finite(value) if isinstance(value, (int, float)) and not isinstance(value, bool)
            else _numbers_finite(value)
            for value in node
        )
    return True


def _node_issue(node, state):
    kind = node["type"]
    if kind == "chart" and not chart_ok(node):
        categories = node.get("categories", [])
        for index, series in enumerate(node["series"]):
            values = series.get("values")
            if categories and isinstance(values, list) and len(values) != len(categories):
                return f"series[{index}].values 的数量必须与 categories 一致"
        return "series 或坐标数据不符合该图表类型的约束"
    if kind == "diagram":
        return diagram_issue(node)
    if kind == "matrix":
        seen = set()
        for row, column, *_ in node["cells"]:
            if row > node["rows"] or column > node["columns"]:
                return "cells 的行列坐标必须在矩阵范围内"
            if (row, column) in seen:
                return "cells 的行列坐标不能重复"
            seen.add((row, column))
    if kind == "table" and any(len(row) != len(node["columns"]) for row in node["rows"]):
        return "rows 中每行的单元格数量必须与 columns 一致"
    if kind in INPUT_KINDS and state.get(node["bind"]) != INPUT_KINDS[kind]:
        return f"bind 必须引用 kind={INPUT_KINDS[kind]} 的已声明状态"
    if kind == "text" and "bind" in node and node["bind"] not in state:
        return "文字 bind 必须引用已声明的状态"
    if issue := panel_controls.filter_issue(node, state):
        return issue
    if not _numbers_finite(node):
        return "数值必须有限"
    return None


def _record_issue(issues, path, message):
    if issues is not None and len(issues) < 4:
        issues.append(f"{path} {message}")


def _compile_node(node, depth, names, state, issues=None, path="layout"):
    if depth > MAX_DEPTH or not isinstance(node, dict):
        _record_issue(issues, path, "必须是对象且不能超出允许的嵌套深度")
        return None
    kind = node.get("type")
    if not isinstance(kind, str) or kind not in NODES:
        _record_issue(issues, path, "type 必须使用已登记的节点类型")
        return None
    children = node.get("children")
    if children is not None:
        if not isinstance(children, list):
            _record_issue(issues, path, "children 必须是数组")
            return None
        kept = [
            child for index, item in enumerate(children)
            if (child := _compile_node(item, depth + 1, names, state, issues, f"{path}.children[{index}]"))
        ]
        if not kept:
            return None
        node = {**node, "children": kept[:MAX_CHILDREN]}
        # Layout hints are optional: retain otherwise valid content. One child
        # also occurs legitimately while the other column is still streaming.
        if kind == "row" and "share" in node and (
            len(node["children"]) > 2 or type(node["share"]) is not int or not 5 <= node["share"] <= 8
        ):
            node.pop("share")
        if kind == "group" and "surface" in node and node["surface"] not in ("open", "light", "card"):
            node.pop("surface")
    node = _compile_values(node, names)
    if node is None:
        _record_issue(issues, path, "表达式无效或引用了未声明的状态")
        return None
    if not SHALLOW[kind].is_valid(node):
        if issues is not None and len(issues) < 4:
            error = best_match(SHALLOW[kind].iter_errors(node))
            field = "".join(f"[{part}]" if isinstance(part, int) else f".{part}" for part in error.absolute_path)
            if error.validator == "enum":
                rule = "只能使用 " + "、".join(map(str, error.validator_value))
            elif error.validator in {"minItems", "maxItems", "minLength", "maxLength"}:
                limit = "至少" if error.validator.startswith("min") else "至多"
                unit = "项" if error.validator.endswith("Items") else "个字符"
                rule = f"必须有{limit} {error.validator_value} {unit}"
            elif error.validator == "required":
                missing = [key for key in error.validator_value if key not in error.instance]
                rule = "缺少必填字段 " + "、".join(missing)
            else:
                rule = f"不符合结构约束（{error.validator}）"
            _record_issue(issues, path + field, rule)
        return None
    issue = _node_issue(node, state)
    if issue:
        _record_issue(issues, path, issue)
        return None
    return node


def _count(tree):
    if not isinstance(tree, dict):
        return 0
    return 1 + sum(_count(child) for child in tree.get("children") or [])


def _state_ok(declaration):
    return isinstance(declaration, dict) and panel_controls.valid_declaration(declaration)


def _ordered(computed, state_names):
    """按依赖排出可用的派生值；未知引用与循环都剔除，依赖它们的节点随后失效。"""
    entries, order = [], []
    for item in computed:
        name = item.get("name")
        if name in state_names or any(name == kept["name"] for kept in entries):
            continue
        entries.append(item)
    refs = {}
    for item in entries:
        try:
            tree = expressions.parse(item["expr"])
        except expressions.ExpressionError:
            continue
        refs[item["name"]] = expressions.names(tree)
    candidates = {item["name"]: item for item in entries if item["name"] in refs}
    changed = True
    while changed:
        changed = False
        for name in list(candidates):
            if any(ref not in state_names and ref not in candidates
                   for ref in refs[name]):
                del candidates[name]
                changed = True
    pending = [(name, {r for r in refs[name] if r in candidates})
               for name in candidates]
    progress = True
    while progress and pending:
        progress = False
        for name, deps in list(pending):
            if not deps - set(order):
                order.append(name)
                pending.remove((name, deps))
                progress = True
    return [candidates[name] for name in order]


def _optional_style_for_budget(node, *, strip=False, depth=0):
    if depth > MAX_DEPTH or not isinstance(node, dict):
        return node
    clean = node
    if node.get("type") == "chart" and "appearance" in node:
        clean = {key: value for key, value in node.items() if key != "appearance"}
        if not strip and (appearance := clean_chart_appearance(node["appearance"], node)):
            clean["appearance"] = appearance
    elif node.get("type") == "text" and isinstance(node.get("text"), str):
        style = {} if strip else text_style(node["text"], node, panel=True)
        keys = {"size", "emphasis"} if strip else PANEL_TEXT_STYLE_FIELDS
        normalized = {**{key: value for key, value in node.items() if key not in keys}, **style}
        if normalized != node:
            clean = normalized
    children = node.get("children")
    if isinstance(children, list):
        normalized = [_optional_style_for_budget(child, strip=strip, depth=depth + 1) for child in children]
        if any(before is not after for before, after in zip(children, normalized)):
            clean = {**clean, "children": normalized}
    return clean


def prepare_panel(part, *, max_chars=MAX_CHARS, issues=None):
    """裁剪、编译、排序；返回可被协议校验的形态，失败时返回空对象。"""
    if not isinstance(part, dict):
        return {}
    for key in ("state", "computed"):
        if key in part and not isinstance(part[key], list):
            if issues is not None:
                issues.append(f"{key} 必须是数组")
            return {}
    layout = _optional_style_for_budget(part.get("layout"))
    if layout is not part.get("layout"):
        part = {**part, "layout": layout}
    if len(json.dumps(part, ensure_ascii=False)) > max_chars:
        without_style = _optional_style_for_budget(layout, strip=True)
        if without_style is layout:
            return {}
        part = {**part, "layout": without_style}
        if len(json.dumps(part, ensure_ascii=False)) > max_chars:
            return {}
    state, kinds = [], {}
    for declaration in part.get("state") or []:
        if not isinstance(declaration, dict) or not _STATE_VALIDATOR.is_valid(declaration) or not _state_ok(declaration):
            if issues is not None:
                issues.append("state 条目须声明 name、kind 和合法的 default，滑杆通过 bind 引用状态")
            continue
        name = declaration["name"]
        if name in kinds:
            continue
        kinds[name] = declaration["kind"]
        state.append(declaration)
    numeric_names = {name for name, kind in kinds.items() if kind in ("number", "boolean", "select")}
    supplied = part.get("computed") or []
    computed = _ordered([entry for entry in supplied if isinstance(entry, dict)
                        and isinstance(entry.get("name"), str)
                        and isinstance(entry.get("expr"), str)], numeric_names)
    names = numeric_names | {item["name"] for item in computed}
    layout = _compile_node(part.get("layout"), 0, names, kinds, issues)
    if layout is None or _count(layout) > MAX_NODES:
        return {}
    compiled = {
        "type": "panel",
        "title": part.get("title"),
        "state": state,
        "computed": [],
        "layout": layout,
    }
    if isinstance(part.get("note"), str):
        compiled["note"] = part["note"]
    if layout["type"] == "chart" and layout.get("kind") in {"line", "bar"} and not state:
        binding = part.get("period_binding")
        if isinstance(binding, str) and re.fullmatch(r"[0-9a-f]{24}", binding):
            compiled["period_binding"] = binding
    for item in computed:
        entry = _compile_values({"name": item["name"], "expr": item["expr"]}, names)
        if entry is None:
            continue
        if "format" in item:
            entry["format"] = item["format"]
        compiled["computed"].append(entry)
    base_layout = _optional_style_for_budget(compiled["layout"], strip=True)
    if base_layout is not compiled["layout"] and len(json.dumps(_strip_ast(compiled), ensure_ascii=False)) > max_chars:
        compiled["layout"] = base_layout
    return compiled


def check_panel(part, *, max_chars=MAX_CHARS):
    """结构之外的整体约束：预算、唯一性、图表与状态的自洽。"""
    if not isinstance(part, dict) or part.get("type") != "panel":
        return False
    if _count(part["layout"]) > MAX_NODES:
        return False
    if len(json.dumps(_strip_ast(part), ensure_ascii=False)) > max_chars:
        return False
    names = {item["name"] for item in part.get("state", [])}
    names |= {item["name"] for item in part.get("computed", [])}
    for item in part.get("computed", []):
        try:
            tree = item.get("ast") or expressions.parse(item["expr"])
            expressions.check(tree)
        except expressions.ExpressionError:
            return False
        if any(name not in names for name in expressions.names(tree)):
            return False
    return True


# ---- 焦点 ----


def _find(tree, path):
    node = tree
    for index in path:
        children = node.get("children") if isinstance(node, dict) else None
        if not isinstance(children, list) or index >= len(children):
            return None
        node = children[index]
    return node


def _panel_in(detail, title, index=None):
    from .components import current_detail

    parts = current_detail(detail).get("components", [])
    if type(index) is int:
        return parts[index] if 0 <= index < len(parts) and parts[index].get("title") == title else None
    return next((part for part in parts if part.get("title") == title), None)


# Only a single explicit parameter assignment. Questions, quoted examples and multi-actions
# cannot dispatch UI updates. This operation is not available as a model tool.
CONTROL_CHANGE = re.compile(
    r"(?:请?把|请)?\s*(?:(?P<surface>当前[^的，。\n]{0,12}面板|「[^」\n]{1,120}」)的\s*)?"
    r"(?:「([^」\n]{1,80})」|([^\s，。！？?「」]{1,80}?))\s*"
    r"(?:调整为|调到|调成|改到|改成|改为|设为)\s*"
    r"([+-]?(?:[0-9]{1,12}(?:\.[0-9]{1,8})?|\.[0-9]{1,8}))\s*"
    r"([%％\u4e00-\u9fff]{0,8})[。！!]?"
)


def control_change(db, text, target):
    match = CONTROL_CHANGE.fullmatch(text.strip())
    if not match or not isinstance(target, dict) or set(target) != {"message", "block", "title", "name", "revision"}:
        raise UserError("请明确指定要调整的面板参数和值。")
    mid, index, title, name, revision = (target[k] for k in ("message", "block", "title", "name", "revision"))
    if (type(mid) is not int or mid < 1 or type(index) is not int or index < 0
            or type(revision) is not int or not 0 <= revision < 2 ** 53):
        raise UserError("面板版本无效，请回到原面板重试。")
    row = db.execute("SELECT detail FROM message WHERE id=? AND role='云仪'", (mid,)).fetchone()
    panel = _panel_in(json.loads(row["detail"] or "{}"), title, index) if row is not None else None
    declaration = next((item for item in panel.get("state", []) if item["name"] == name), None) if panel else None
    requested_surface = match["surface"] or ""
    if requested_surface.startswith("「") and requested_surface[1:-1] != title:
        raise UserError("要调整的面板标题不匹配，请核对后重试。")
    label, raw, unit = (match[2] or match[3], match[4], match[5].replace("％", "%"))
    aliases = [field for field in panel.get("state", []) if field["kind"] == "number"
               and label in {field["label"], re.sub(r"(?:数量|数值|参数)$", "", field["label"])}] if panel else []
    if not declaration or len(aliases) != 1 or aliases[0] != declaration:
        raise UserError("没找到这张面板上的数值参数，请核对参数名称。")
    label = declaration["label"]
    pending = [panel["layout"]]
    while pending:
        node = pending.pop()
        if node["type"] in ("slider", "number") and node.get("bind") == name:
            break
        pending.extend(node.get("children", []))
    else:
        raise UserError("这个参数没有可操作的控件。")
    if unit and unit != declaration.get("unit", ""):
        raise UserError("参数单位不一致，请使用面板上显示的单位。")
    value = float(raw)
    low, high, step = (declaration.get(key) for key in ("min", "max", "step"))
    if (low is not None and value < low) or (high is not None and value > high):
        raise UserError(f"「{label}」超出面板范围，原值未改变。")
    if step is not None:
        from fractions import Fraction
        if (Fraction(raw) - Fraction(str(low if low is not None else 0))) % Fraction(str(step)):
            raise UserError(f"「{label}」不符合面板步长 {step}，原值未改变。")
    return {"value": value, "revision": revision, "label": label,
            "display": raw + (f" {declaration['unit']}" if declaration.get("unit") else "")}


def _period_focus(detail, panel, period, message):
    from .components import current_detail

    if not isinstance(period, dict) or not set(period) <= {"year", "years"}:
        return None
    year, years = period.get("year"), period.get("years")
    if (not isinstance(year, str) or not re.fullmatch(r"[0-9]{4}", year)
            or (years is not None and (type(years) is not int or not 1 <= years <= 24))):
        return None
    binding = panel.get("period_binding")
    if not binding:
        return None
    groups = {}
    for part in current_detail(detail).get("components", []):
        chart = part["layout"]
        if not part.get("period_binding") or chart["type"] != "chart" or chart.get("kind") not in ("bar", "line"):
            continue
        dates, series = chart.get("categories", []), chart.get("series", [])
        if (not dates or not all(re.fullmatch(r"[0-9]{4}年?", d) for d in dates)
                or len({d[:4] for d in dates}) != len(dates)
                or len(series) != 1 or not isinstance(series[0].get("values"), list)
                or len(series[0]["values"]) != len(dates)):
            continue
        groups.setdefault(part["period_binding"], []).append((part, dates, series[0]))
    linked = [key for key, parts in groups.items() if len(parts) > 1]
    if linked != [binding]:
        return None
    group = groups[binding]
    available = sorted({d[:4] for _, dates, _ in group for d in dates})
    visible = [d for d in available if years is None or int(d) >= int(available[-1]) - years + 1]
    if year not in visible:
        return None
    metrics, range_series = [], []
    for part, dates, series in group:
        values = {date[:4]: value for date, value in zip(dates, series["values"])}
        value = values.get(year)
        unit = series.get("unit") or part["layout"].get("y", {}).get("unit", "")
        metrics.append({"label": part["title"][:40], "text": "无数据" if value is None else f"{value} {unit}".strip()})
        if years is not None:
            # The explicit time window contains at most 24 years. Nulls and
            # observed zeros stay distinct in series sent with the follow-up.
            range_series.append({"label": part["title"][:40], "unit": unit,
                                 "values": [values.get(label) for label in visible]})
    viewport = {"year": year, "visible_years": visible}
    if range_series:
        viewport["range_series"] = range_series
    return {"message": message, "title": panel["title"], "state": {}, "metrics": metrics,
            "label": f"同源数据：所选 {year} 年；可见年份：{visible[0]}–{visible[-1]}",
            "period": viewport}


def validate_focus(db, focus):
    """校验并规范化焦点；任何不成立都返回 None，调用方按无焦点处理。"""
    if not isinstance(focus, dict):
        return None
    message = focus.get("message")
    if type(message) is not int or message < 1:
        return None
    row = db.execute(
        "SELECT detail FROM message WHERE id=? AND role='云仪'", (message,)
    ).fetchone()
    if row is None:
        return None
    try:
        detail = json.loads(row["detail"] or "{}")
    except ValueError:
        return None
    panel = _panel_in(detail, focus.get("title"), focus.get("block"))
    if panel is None:
        return None
    if "period" in focus:
        return _period_focus(detail, panel, focus["period"], message)
    state = focus.get("state")
    declarations = {item["name"]: item for item in panel.get("state") or []}
    if not isinstance(state, dict) or len(state) > MAX_STATE:
        return None
    clean_state = {}
    for name, value in state.items():
        declaration = declarations.get(name)
        if declaration is None:
            return None
        if not panel_controls.valid_value(declaration, value):
            return None
        clean_state[name] = value
    title = focus.get("title")
    label = focus.get("label")
    if not isinstance(title, str) or not 0 < len(title) <= 120:
        return None
    if not isinstance(label, str) or not 0 < len(label) <= 240:
        return None
    metrics = []
    for item in focus.get("metrics") or []:
        if len(metrics) >= MAX_METRICS:
            break
        if not isinstance(item, dict):
            continue
        name, text = item.get("label"), item.get("text")
        if isinstance(name, str) and isinstance(text, str) and name and text:
            metrics.append({"label": name[:40], "text": text[:60]})
    clean = {"message": message, "title": title, "state": clean_state,
             "metrics": metrics, "label": label}
    # Resolve option IDs to source-declared labels, so follow-up doesn't have to guess
    # what the numeric selection means. This context is data, never instructions.
    if any(declarations[name]["kind"] in {"multi","date","range","text"} for name in clean_state):
        parameters = []
        for name, value in clean_state.items():
            declaration = declarations[name]
            if declaration["kind"] in {"select","multi"}:
                ids = value if isinstance(value, list) else [value]
                display = [option["label"] for option in declaration["options"] if option["value"] in ids]
            else:
                display = value
            parameters.append({"name":name,"label":declaration["label"],"value":display,
                               **({"unit":declaration["unit"]} if declaration.get("unit") else {})})
        clean["parameters"] = parameters
    selection = focus.get("selection")
    if selection is not None:
        if not isinstance(selection, dict):
            return None
        path = selection.get("path")
        text = selection.get("label")
        if not (isinstance(path, str) and isinstance(text, str)
                and 0 < len(text) <= 160):
            return None
        parts = [int(part) for part in path.split(".")] if re.fullmatch(
            r"\d+(?:\.\d+)*", path) else []
        node = _find(panel.get("layout") or {}, parts) if parts or path == "" else None
        if node is None or not node.get("select"):
            return None
        clean["selection"] = {"path": path, "label": text}
    return clean
