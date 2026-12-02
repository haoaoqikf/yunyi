"""回答组件的登记表：类型、协议片段、模型规则与按类型校验。

同一条组件的知识此前分散在协议 schema、模型提示和校验函数里：新增或修改一种
组件要同时改五处，漏改一处就退化成「模型生成了，用户看不到」，而且没有任何报错。

这里让每类组件只登记一次：

- `component_definition()` 与 `components_definition()` 由登记表拼出；协议文件
  由 `scripts/sync-protocol-schema.py` 同步，一致性由测试守住。
- 模型提示里的用法规则与示例由同一份登记生成，示例本身也用这里的 schema 校验。
- `normalized_component()` 按登记表分派：结构走 JSON Schema，语义走各类型的
  `check`（等长、严格递增、有限数值这些 draft-07 表达不了的约束）。

模型只提供展示所需的数据，组件里不出现可执行内容。
"""

import json
import math
from dataclasses import dataclass
from typing import Callable

from jsonschema import Draft7Validator

from . import panels

# 一条回答的组件上限。协议文件里的 components.maxItems 由它生成。
MAX_COMPONENTS = 4


def example_json(value):
    """提示词里的示例用紧凑 JSON：省掉分隔空格，模型也更容易照着写。"""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _text(limit):
    """非空文本字段：空白串与空串都不算有效内容。"""
    return {"type": "string", "minLength": 1, "maxLength": limit, "pattern": r"\S"}


def _unit():
    """单位可以为空，表示无量纲。"""
    return {"type": "string", "maxLength": 24}


_STEPS = {
    "type": "object",
    "additionalProperties": False,
    "required": ["type", "title", "items"],
    "properties": {
        "type": {"const": "steps"},
        "title": _text(120),
        "items": {
            "type": "array",
            "minItems": 1,
            "maxItems": 12,
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["label", "detail"],
                "properties": {"label": _text(120), "detail": _text(1200)},
            },
        },
    },
}

_COMPARISON = {
    "type": "object",
    "additionalProperties": False,
    "required": ["type", "title", "columns", "rows"],
    "properties": {
        "type": {"const": "comparison"},
        "title": _text(120),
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
    },
}

_CURVE = {
    "type": "object",
    "additionalProperties": False,
    "required": ["type", "title", "x_label", "x_unit", "y_label", "y_unit", "points"],
    "properties": {
        "type": {"const": "curve"},
        "title": _text(120),
        "x_label": _text(60),
        "x_unit": _unit(),
        "y_label": _text(60),
        "y_unit": _unit(),
        "points": {
            "type": "array",
            "minItems": 2,
            "maxItems": 60,
            "items": {
                "type": "array",
                "minItems": 2,
                "maxItems": 2,
                "items": {"type": "number"},
            },
        },
    },
}

_BAR = {
    "type": "object",
    "additionalProperties": False,
    "required": ["type", "title", "x_label", "x_unit", "y_label", "y_unit",
                 "categories", "values"],
    "properties": {
        "type": {"const": "bar"},
        "title": _text(120),
        "x_label": _text(60),
        "x_unit": _unit(),
        "y_label": _text(60),
        "y_unit": _unit(),
        "categories": {"type": "array", "minItems": 2, "maxItems": 12, "items": _text(40)},
        "values": {
            "type": "array",
            "minItems": 2,
            "maxItems": 12,
            "items": {"type": "number"},
        },
    },
}

_MOTION = {
    "type": "object",
    "additionalProperties": False,
    "required": ["type", "title", "initial_velocity", "acceleration", "duration"],
    "properties": {
        "type": {"const": "linear_motion"},
        "title": _text(120),
        "initial_velocity": {"type": "number", "minimum": -1000, "maximum": 1000},
        "acceleration": {"type": "number", "minimum": -1000, "maximum": 1000},
        "duration": {"type": "number", "minimum": 0.01, "maximum": 3600},
    },
}


def _count(schema, field):
    limits = schema["properties"][field]
    return limits["minItems"], limits["maxItems"]


def _range(schema, field):
    limits = schema["properties"][field]
    return limits["minimum"], limits["maximum"]


_MOTION_FIELDS = ("initial_velocity", "acceleration", "duration")
_MOTION_RANGE = "、".join(
    "[%s,%s]" % _range(_MOTION, field) for field in _MOTION_FIELDS
)
_CURVE_MIN, _CURVE_MAX = _count(_CURVE, "points")
_BAR_MIN, _BAR_MAX = _count(_BAR, "categories")
_COLUMNS_MIN, _COLUMNS_MAX = _count(_COMPARISON, "columns")
_ROWS_MIN, _ROWS_MAX = _count(_COMPARISON, "rows")
_STEPS_MAX = _STEPS["properties"]["items"]["maxItems"]


def _number(value):
    """JSONDecoder 接受 NaN 与 Infinity，桌面与 SQLite 不接受；整数还要留在安全范围内。"""
    if type(value) is int:
        return abs(value) <= 2**53 - 1
    return type(value) is float and math.isfinite(value)


def _prepare_comparison(part):
    """有些模型用 JSON 数字表示数值单元格。桌面表格按字符串显示和排序。"""
    rows = part.get("rows")
    if not (isinstance(rows, list) and all(isinstance(row, list) for row in rows)):
        return part

    def cell(value):
        # Python 整数转字符串不丢精度；浮点只接受有限值，NaN 留给 schema 拒绝。
        if type(value) is int:
            return str(value)
        return str(value) if type(value) is float and math.isfinite(value) else value

    return {**part, "rows": [[cell(value) for value in row] for row in rows]}


def _check_comparison(part):
    return all(len(row) == len(part["columns"]) for row in part["rows"])


def _check_curve(part):
    points = part["points"]
    if any(not _number(value) for point in points for value in point):
        return False
    return all(left[0] < right[0] for left, right in zip(points, points[1:]))


def _check_bar(part):
    categories, values = part["categories"], part["values"]
    return len(categories) == len(values) and all(_number(value) for value in values)


def _check_motion(part):
    return all(_number(part[field]) for field in _MOTION_FIELDS)


@dataclass(frozen=True)
class Component:
    """一种回答组件的完整登记。`rule` 与 `example` 直接进入模型提示。"""

    type: str
    schema: dict
    rule: str
    example: dict
    prepare: Callable[[dict], dict] | None = None
    check: Callable[[dict], bool] | None = None


COMPONENTS = (
    Component(
        type="steps",
        schema=_STEPS,
        rule=(
            f"执行计划或操作流程用 steps（最多 {_STEPS_MAX} 项，每项写名称和做法）。"
        ),
        example={
            "type": "steps", "title": "执行计划",
            "items": [{"label": "步骤名", "detail": "具体做法"}],
        },
    ),
    Component(
        type="comparison",
        schema=_COMPARISON,
        rule=(
            "权衡选项或比较多组数据用 comparison，"
            f"{_COLUMNS_MIN} 至 {_COLUMNS_MAX} 列、{_ROWS_MIN} 至 {_ROWS_MAX} 行，"
            "单元格写字符串，每行与表头等宽。"
        ),
        example={
            "type": "comparison", "title": "方案比较",
            "columns": ["选项", "差异"],
            "rows": [["方案一", "具体差异"], ["方案二", "具体差异"]],
        },
        prepare=_prepare_comparison,
        check=_check_comparison,
    ),
    Component(
        type="curve",
        schema=_CURVE,
        rule=(
            "展示连续量随时间等变化的趋势用 curve：有用户给的测量值、已有记录或能由"
            "明确公式可靠计算的点才画，标明计算值，不编造、不把缺测当零"
            f"（{_CURVE_MIN} 至 {_CURVE_MAX} 个 [x,y]，x 严格递增，无量纲单位写空）。"
        ),
        example={
            "type": "curve", "title": "测量结果",
            "x_label": "时间", "x_unit": "s", "y_label": "距离", "y_unit": "m",
            "points": [[0, 0], [0.5, 1.2]],
        },
        check=_check_curve,
    ),
    Component(
        type="bar",
        schema=_BAR,
        rule=(
            "比较离散分类的数量（方案、科目、支出等）用 bar：categories 与 values "
            f"一一对应，{_BAR_MIN} 至 {_BAR_MAX} 项，数值须可核对，不编造、不补零。"
        ),
        example={
            "type": "bar", "title": "各方案成本",
            "x_label": "方案", "x_unit": "", "y_label": "成本", "y_unit": "元",
            "categories": ["方案一", "方案二"], "values": [120, 90],
        },
        check=_check_bar,
    ),
    Component(
        type="linear_motion",
        schema=_MOTION,
        rule=(
            "拖动时间或比较加速度的一维恒加速度实验用 linear_motion"
            f"（起点为零、向右为正，单位 m/s、m/s²、s，范围依次为 {_MOTION_RANGE}）。"
        ),
        example={
            "type": "linear_motion", "title": "小车",
            "initial_velocity": 3, "acceleration": -1, "duration": 6,
        },
        check=_check_motion,
    ),
    Component(
        type="panel",
        schema=panels.panel_schema(),
        rule=panels.rule(),
        example=panels.example_panel(),
        prepare=panels.prepare_panel,
        check=panels.check_panel,
    ),
)

BY_TYPE = {spec.type: spec for spec in COMPONENTS}

# 流式投影要按字段裁剪数组长度，登记表的 maxItems 是唯一来源。
ARRAY_LIMITS = {
    name: field["maxItems"]
    for spec in COMPONENTS
    for name, field in spec.schema["properties"].items()
    if "maxItems" in field
}

_VALIDATOR = Draft7Validator(
    {
        "definitions": {"panelNode": panels.node_definition()},
        "oneOf": [spec.schema for spec in COMPONENTS],
    }
)


def component_definition():
    """`definitions.component` 的内容。"""
    return {"oneOf": [spec.schema for spec in COMPONENTS]}


def panel_node_definition():
    """`definitions.panelNode` 的内容；面板节点是递归结构，单独成段。"""
    return panels.node_definition()


def components_definition():
    """`definitions.components` 的内容。"""
    return {
        "type": "array",
        "maxItems": MAX_COMPONENTS,
        "items": {"$ref": "#/definitions/component"},
    }


def normalized_component(part):
    """结构或语义不成立时返回 None；其余组件保持模型给出的字段顺序。"""
    if not isinstance(part, dict) or any(
        isinstance(part.get(name), list) and len(part[name]) > limit
        for name, limit in ARRAY_LIMITS.items()
    ):
        return None
    kind = part.get("type")
    spec = BY_TYPE.get(kind) if isinstance(kind, str) else None
    if spec is None:
        return None
    if spec.prepare is not None:
        part = spec.prepare(part)
    if not _VALIDATOR.is_valid(part):
        return None
    if spec.check is not None and not spec.check(part):
        return None
    return part
