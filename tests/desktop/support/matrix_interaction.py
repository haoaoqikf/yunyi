"""交互组合夹具：显示数据均为示例，交互与对话焦点由实际应用处理。"""

import json


def panel(title, *children, state=None):
    result = {
        "type": "panel",
        "title": title,
        "layout": {"type": "vstack", "children": list(children)},
    }
    if state:
        result["state"] = state
    return result


def response(body, component, tail=""):
    return json.dumps({"body": body, "component": component, "tail": tail}, ensure_ascii=False)


def slider(name):
    return {"type": "slider", "bind": name}


def parameter(name, label, default, low, high, unit):
    return {"name": name, "kind": "number", "label": label, "default": default,
            "min": low, "max": high, "step": 1, "unit": unit}


def chart(title, values, *, kind="line", unit="件", select=False):
    node = {"type": "chart", "kind": kind, "title": title, "x": {"label": "周期"},
            "y": {"label": "数量", "unit": unit}, "series": [{"label": "数量", "values": values}]}
    if isinstance(values, list):
        node["categories"] = ["第一期", "第二期", "第三期"]
    if select:
        node["select"] = "point"
    return node


def series(expr):
    return {"each": "t", "from": 1, "to": 3, "step": 1, "expr": expr}


def replies():
    single = response("调整日产量，观察三天累计产出。", panel(
        "三天产量试算",
        slider("daily"),
        chart("累计产出", series("daily * t")),
        state=[parameter("daily", "日产量", 5, 1, 10, "件")],
    ))
    multi = response("投入与损耗都能改变结果。", panel(
        "入库容量试算",
        {"type": "row", "children": [slider("daily"), slider("loss")]},
        {"type": "metric", "label": "三期净入库", "value": {"expr": "(daily - loss) * 3"}, "unit": "件"},
        {"type": "text", "tone": "muted", "text": "两图都以件计，纵轴独立；比较数量请读刻度或数据。"},
        {"type": "row", "children": [
            chart("累计投入", series("daily * t")),
            chart("累计净入库", series("(daily - loss) * t")),
        ]},
        state=[parameter("daily", "每期投入", 6, 3, 12, "件"), parameter("loss", "每期损耗", 1, 0, 2, "件")],
    ))
    graph = response("从图形明细选择一个观测点。", panel(
        "监测数据选点", chart("到货数量", [8, 14, 11], kind="bar", select=True),
    ))
    table = response("从供应明细中选出交付较快的渠道。", panel(
        "供应选择",
        {"type": "table", "title": "渠道交付比较", "select": "row", "columns": ["渠道", "天数", "备注"],
         "rows": [["东线", "7", "固定日发车"], ["南线", "3", "需提前预约"], ["北线", "14", "跨区转运"]]},
    ))
    timeline = response("按阶段核对上架流程。", panel(
        "上架阶段选择",
        {"type": "timeline", "select": "item", "items": [
            {"time": "09:00", "label": "货品签收", "detail": "核对外包装"},
            {"time": "10:30", "label": "抽样检查", "detail": "记录合格率"},
            {"time": "14:00", "label": "完成上架", "detail": "确认货位信息"},
        ]},
    ))
    flow = {"type": "diagram", "kind": "flow", "title": "补货路径",
            "nodes": [{"id": "start", "label": "读取库存"}, {"id": "order", "label": "发送补货单"}],
            "edges": [{"from": "start", "to": "order"}]}
    narrative = "\n\n".join([
        response("先看三期消耗。", panel("仓库消耗回顾", chart("历史消耗", [12, 19, 16], kind="bar"))),
        response("再找到补货路径。", panel("仓库补货流程", flow)),
        response("最后改变一批数量。", panel(
            "补货数量试算",
            slider("batch"),
            chart("到货数量估计", series("batch * t"), kind="area"),
            state=[parameter("batch", "每批数量", 8, 2, 15, "件")],
        ), "补货试算不包含运输延误。"),
    ])
    return [
        single, multi, graph, response("在本例中，第二期有 14 件到货。", None),
        table, response("南线在本例中需要 3 天。", None),
        timeline, response("抽样检查安排在 10:30。", None), narrative,
    ]
