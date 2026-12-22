"""Bounded interaction data and declarative filters, never executable model code."""
import datetime
from decimal import Decimal
import math
import re

NAME = {"type": "string", "pattern": "^[a-z][a-z0-9_]{0,23}$"}
LABEL = {"type": "string", "minLength": 1, "maxLength": 40, "pattern": r"\S"}
OPTION = {"type": "object", "additionalProperties": False, "required": ["value", "label"],
          "properties": {"value": {"type": "number"}, "label": LABEL}}
OPTIONS = {"type": "array", "minItems": 2, "maxItems": 8, "items": OPTION}
PAIR = {"type": "array", "minItems": 2, "maxItems": 2, "items": {"type": "number"}}
DATE = {"type": "string", "pattern": r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$"}
DATE_PAIR = {"type": "array", "minItems": 2, "maxItems": 2, "items": DATE}


def declaration(kind, default, extra, required=()):
    return {"type": "object", "additionalProperties": False,
            "required": ["name", "kind", "label", "default", *required],
            "properties": {"name": NAME, "kind": {"const": kind}, "label": LABEL,
                           "default": default, **extra}}


STATES = [
    declaration("text", {"type": "string", "maxLength": 400},
                {"maxLength": {"type": "integer", "minimum": 1, "maximum": 400},
                 "required": {"type": "boolean"}, "placeholder": {"type": "string", "maxLength": 80}}),
    declaration("multi", {"type": "array", "maxItems": 8, "uniqueItems": True, "items": {"type": "number"}},
                {"options": OPTIONS, "required": {"type": "boolean"}}, ("options",)),
    declaration("date", {"oneOf": [DATE, DATE_PAIR]},
                {"mode": {"enum": ["date", "datetime", "range"]}, "min": DATE, "max": DATE}, ("mode",)),
    declaration("range", PAIR,
                {"min": {"type": "number"}, "max": {"type": "number"}, "step": {"type": "number", "exclusiveMinimum": 0},
                 "unit": {"type": "string", "maxLength": 12}}, ("min", "max", "step")),
]
FILTERS = {"type": "array", "minItems": 1, "maxItems": 4, "items": {
    "type": "object", "additionalProperties": False, "required": ["bind", "target"],
    "properties": {"bind": NAME, "target": {"enum": ["series", "category", "column"]},
                   "column": {"type": "integer", "minimum": 0, "maximum": 5}}}}


def finite(value):
    return type(value) is int and abs(value) <= 2**53 - 1 or type(value) is float and math.isfinite(value)


def date_valid(value, mode):
    if not isinstance(value, str):
        return False
    try:
        if mode == "datetime":
            return bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", value)) and datetime.datetime.fromisoformat(value) is not None
        return bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", value)) and datetime.date.fromisoformat(value) is not None
    except ValueError:
        return False


def valid_value(decl, value):
    kind = decl["kind"]
    if kind == "boolean":
        return type(value) is bool
    if kind == "text":
        return isinstance(value, str) and len(value) <= decl.get("maxLength", 400)
    if kind in ("select", "multi"):
        values = [item["value"] for item in decl["options"]]
        items = value if kind == "multi" else [value]
        return (isinstance(items, list) and len(items) <= len(values)
                and all(finite(v) and v in values for v in items) and len(set(items)) == len(items))
    if kind == "date":
        mode = decl["mode"]
        items = value if mode == "range" else [value]
        return (isinstance(items, list) and len(items) == (2 if mode == "range" else 1)
                and all(date_valid(v, mode) and decl.get("min", v) <= v <= decl.get("max", v) for v in items)
                and items == sorted(items))
    if kind == "range":
        if not (isinstance(value, list) and len(value) == 2 and all(finite(v) for v in value)
                and decl["min"] <= value[0] <= value[1] <= decl["max"]):
            return False
        return all(v == decl["max"] or (Decimal(str(v)) - Decimal(str(decl["min"]))) % Decimal(str(decl["step"])) == 0 for v in value)
    return finite(value) and decl.get("min", value) <= value <= decl.get("max", value)


def valid_declaration(decl):
    kind = decl["kind"]
    if kind in ("select", "multi"):
        values = [item["value"] for item in decl["options"]]
        labels = [item["label"] for item in decl["options"]]
        if not all(finite(v) for v in values) or len(set(values)) != len(values) or len(set(labels)) != len(labels):
            return False
    if kind in ("number", "range"):
        if any(not finite(decl[k]) for k in ("min", "max", "step") if k in decl):
            return False
        if "min" in decl and "max" in decl and decl["min"] >= decl["max"]:
            return False
        if kind == "range" and (not math.isfinite(decl["max"] - decl["min"]) or
                               (decl["max"] - decl["min"]) / decl["step"] > 1000000):
            return False
    if kind == "date":
        if any(not date_valid(decl[k], decl["mode"]) for k in ("min", "max") if k in decl):
            return False
        if "min" in decl and "max" in decl and decl["min"] > decl["max"]:
            return False
    return valid_value(decl, decl["default"])


def filter_issue(node, kinds):
    filters = node.get("filters", [])
    if not filters:
        return None
    for rule in filters:
        target, bind = rule["target"], rule["bind"]
        if kinds.get(bind) not in {"text", "select", "multi", "date", "range"}:
            return "filters.bind 必须引用 text/select/multi/date/range 状态"
        if node["type"] == "table":
            if target != "column" or rule.get("column", -1) not in range(len(node["columns"])):
                return "表格过滤必须指定有效的 column（从0开始）"
        elif target not in ("series", "category") or "column" in rule:
            return "图表过滤只支持 series/category"
        elif (node["kind"] not in ("bar", "line", "area", "mixed") or not node.get("categories")
              or not all(isinstance(s.get("values"), list) for s in node["series"])):
            return "图表过滤仅用于有 categories 的静态折线、柱状、面积及柱线组合图"
    return None


GUIDANCE = (
    '交互原生节点：input(bind text)、multi(bind multi)、date(bind date)、range(bind range)、button。'
    'text 状态 default 字符串，maxLength<=400、required、placeholder 可选；input.variant=line/multiline。'
    'multi 状态 options=[{"value":1,"label":"甲"},...]，default=[1]，可选 required。'
    'date 状态 mode=date/datetime/range，default="2026-01-01"、"2026-01-01T12:00" 或两项日期数组。'
    'range 状态 min/max/step/default=[下限,上限]，可选 unit。'
    'select.variant=dropdown/radio/segmented；toggle.variant=switch/checkbox。控件可选 size=sm/md/lg、tone=neutral/accent；multi/select/date 可选 orientation=horizontal/vertical。'
    'button.label 与 action=reset/apply/submit（本地重置、应用当前参数、填入继续分析草稿，用户发送才调用AI）。'
    '图表/表格可声明 filters=[{"bind":"companies","target":"series"}] 或 {"bind":"years","target":"category"}；'
    '表格 target=column,column=从0开始的列号。text匹配子串，select/multi匹配选项label，range匹配纯数字，date匹配ISO日期。'
    '多个过滤条件取交集；筛选只改变本地展示，原始数据保留。仅静态分类折线/柱/面积/柱线支持过滤。'
    '数值与布尔值才可进入计算公式；其它状态可用于过滤、text.bind（显示值，text 为前缀）及显式提交。'
    '控件的 label/default/options/min/max 等只写在 state 声明，不要重复写到 layout 节点；按钮例外有 label。'
)

EXAMPLE_GUIDANCE = (
    '宽屏交互分析的完整示例（按本题替换标签和数据；只需表单时省略图表）。先将图表与控件放进同一横向主次组，控件不跨整屏拉伸，避免把所有控件堆在主图上方：'
    '{"body":"按条件查看数据。","component":{"type":"panel","title":"筛选","state":['
    '{"name":"q","kind":"text","label":"备注","default":""},'
    '{"name":"c","kind":"multi","label":"公司","default":[1,2],"options":[{"value":1,"label":"甲"},{"value":2,"label":"乙"}]},'
    '{"name":"d","kind":"date","label":"日期","mode":"date","default":"2026-01-01"},'
    '{"name":"y","kind":"range","label":"年份","min":2024,"max":2025,"step":1,"default":[2024,2025]}'
    '],"computed":[],"layout":{"type":"vstack","children":['
    '{"type":"row","share":7,"children":['
    '{"type":"chart","kind":"line","title":"趋势","x":{"label":"年份"},"categories":["2024","2025"],'
    '"series":[{"label":"甲","values":[10,20]},{"label":"乙","values":[5,9]}],'
    '"filters":[{"bind":"c","target":"series"},{"bind":"y","target":"category"}]},'
    '{"type":"group","title":"分析条件","surface":"light","children":['
    '{"type":"multi","bind":"c"},{"type":"range","bind":"y"},{"type":"input","bind":"q","variant":"multiline"},'
    '{"type":"date","bind":"d"},{"type":"button","label":"继续分析","action":"submit"}]}]},'
    '{"type":"table","title":"明细","columns":["公司","年份","数值"],'
    '"rows":[["甲","2024","10"],["甲","2025","20"],["乙","2024","5"],["乙","2025","9"]],'
    '"filters":[{"bind":"c","target":"column","column":0},{"bind":"y","target":"column","column":1}]}]}}}。'
    '图表 categories 使用纯数字字符串年份，series.label 与公司 option.label 精确一致，表格每行一家公司一个年份。'
    '不要把 state 声明放进节点，也不要给 input/multi/date/range 添加 label/value/options 属性。'
)
