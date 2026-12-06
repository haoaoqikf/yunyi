"""六组数据型对话面板：每组使用可验证的独立口径。"""

import json


def _panel(title, lead, children, tail):
    return json.dumps({
        "body": lead,
        "component": {"type": "panel", "title": title,
                      "layout": {"type": "vstack", "children": children}},
        "tail": tail,
    }, ensure_ascii=False)


def _chart(kind, title, unit, categories, series, **fields):
    return {"type": "chart", "kind": kind, "title": title, "select": "point",
            "x": {"label": "类别"}, "y": {"label": "数值", "unit": unit},
            "categories": categories, "series": series, **fields}


def _series(label, values):
    return {"label": label, "values": values}


def _metric(label, value, unit):
    return {"type": "metric", "label": label, "value": value, "unit": unit}


def replies():
    months = ["一月", "二月", "三月", "四月"]
    days = ["周一", "周二", "周三"]
    return [
        _panel("维修工单概况", "## 积压工单已连续三个月减少\n\n四月待处理工单降到了 24 单。", [
            {"type": "vstack", "children": [
                {**_metric("剩余工单", 24, "单"), "tone": "hero"},
                _chart("line", "月末待处理工单", "单", months, [_series("待处理", [42, 36, 31, 24])], x={"label": "月份"}),
            ]},
            {"type": "grid", "columns": 2, "children": [
                _metric("本月完结", 96, "单"),
                _metric("平均处理时长", 18, "小时"),
            ]},
        ], "月末口径只计算仍未关闭的工单。"),
        _panel("仓库作业双图对照", "入库在周二达到高点，出库峰值在周三。", [
            {"type": "row", "children": [
                _chart("bar", "入库箱数", "箱", days, [_series("入库", [31, 60, 45])], x={"label": "日期"}),
                _chart("line", "出库箱数", "箱", days, [_series("出库", [26, 18, 55])], x={"label": "日期"}),
            ]},
            {"type": "text", "tone": "muted", "text": "两图共用日期和箱数单位，但纵轴刻度独立。"},
        ], "不能用柱子和折线的屏幕高度直接比较绝对数量。"),
        _panel("实际与计划同图", "周三实际产量高于计划 7 吨。", [
            _chart("mixed", "每日产量与计划", "吨", days, [
                {**_series("实际产量", [37, 40, 49]), "kind": "bar"},
                {**_series("计划产量", [36, 41, 42]), "kind": "line"},
            ], x={"label": "日期"}, y={"label": "产量", "unit": "吨"}),
        ], "同一坐标轴对比当天计划与实际。"),
        _panel("维修支出构成", "备件占支出一半。", [
            {"type": "grid", "columns": 2, "children": [
                _chart("ring", "维修支出份额", "万元", ["备件", "人工", "运输"],
                       [_series("支出", [18, 12, 6])]),
                {"type": "table", "title": "分项支出", "columns": ["项目", "支出（万元）", "备注"],
                 "rows": [["人工", "12", "按班次汇总"], ["运输", "6", "按运单汇总"], ["备件", "18", "安装与维护记录：" + "已根据供应商对账单逐笔核对，并保留原件以便后续复核。" * 5 + "完整标记END"]]},
            ]},
        ], "合计 36 万元，构成图和表格使用同一份金额。"),
        _panel("客服时长异常复盘", "多数对话不到 15 分钟，重点看周三晚班。", [
            {"type": "chart", "kind": "histogram", "title": "会话时长分布",
             "x": {"label": "时长区间", "unit": "分钟"}, "y": {"label": "会话数", "unit": "条"},
             "series": [{"label": "抽样会话", "samples": [1, 2, 3, 5, 7, 9, 12, 51]}],
             "binCount": 4},
            _chart("heatmap", "各班次平均处理时间", "分钟", days, [
                {"label": "平均时长", "unit": "分钟", "cells": [[0, 0, 8], [1, 0, 9], [2, 0, 7],
                                        [0, 1, 11], [1, 1, None], [2, 1, 51]]},
            ], x={"label": "星期"}, y={"label": "班次"}, yCategories=["白班", "晚班"]),
            {"type": "text", "tone": "strong", "text": "周三晚班 51 分钟，优先复盘长会话；周二晚班没有数据。"},
        ], "缺失值不填成零，抽样不代表全部会话。"),
        _panel("上线阶段与延迟", "上线期间的延迟峰值，发生在开始切流之后。", [
            _chart("line", "上线期间响应延迟", "毫秒", days, [_series("延迟", [230, 410, 255])], x={"label": "日期"}, y={"label": "延迟", "unit": "毫秒"}),
            {"type": "group", "title": "上线里程碑", "children": [{"type": "timeline", "items": [
                {"time": "周一", "label": "建立延迟基线", "detail": "预发布验证"},
                {"time": "周二", "label": "开始切流", "detail": "峰值 410 毫秒"},
                {"time": "周三", "label": "扩容完成", "detail": "观察延迟回落"},
            ]}]},
        ], "时间相邻能帮助定位，不能单凭这张图断定原因。"),
    ]
