"""已知数值经真实核心校验与 OpenUI、ECharts 双方呈现的受控 HTTP 夹具。"""

import argparse
import importlib
import json
import os
from pathlib import Path
import sys
import time

from yunyi_core.storage import Store, message, save_setting

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "packages/core/tests"))
from fixtures.fake_provider import FakeProvider


def chart(kind, title, x, series, **fields):
    return {"type": "chart", "kind": kind, "title": title, "x": {"label": x},
            "series": series, "select": "point", **fields}


def sequence_audit():
    def series(label, start, end, step, expr="x"):
        return [{"label": label, "values": {"each": "x", "from": start, "to": end, "step": step, "expr": expr}}]

    return "数列验收如下。\n\n" + json.dumps({"component": {
        "type": "panel", "title": "连续采样验收", "state": [
            {"name": "limit", "kind": "number", "label": "门槛", "default": 3, "min": 0, "max": 3, "step": 1},
        ], "layout": {"type": "vstack", "children": [
            chart("line", "微小区间", "横坐标", series("结果", 0, 2e-10, 1e-10)),
            chart("bar", "精细柱距", "横坐标", series("结果", 1.00000001, 1.00000003, 1e-8)),
            {"type": "slider", "bind": "limit"},
            chart("area", "门槛响应", "横坐标", series("结果", 0, 2, 1, "sqrt(x-limit)")),
        ]},
    }}, ensure_ascii=False)


def panel():
    return {
        "type": "panel", "title": "统计方式验收",
        "layout": {"type": "vstack", "children": [
            chart("line", "不等间隔检测", "小时", [{"label": "检查值", "points": [
                [-1, 8], [2, None], [10, 18], [12, 17],
            ]}], y={"label": "浓度", "unit": "毫克"}),
            chart("mixed", "预估与实测", "日期", [
                {"label": "实测", "kind": "bar", "values": [5, 0, 6]},
                {"label": "预估", "kind": "line", "values": [4, None, 8]},
            ], y={"label": "产量", "unit": "吨"}, categories=["甲日", "乙日", "丙日"]),
            {"type": "vstack", "children": [
                chart("histogram", "处理时长分布", "耗时区间",
                      [{"label": "样本", "samples": [0, 1, 1, 2, 3, 4, 4]}],
                      y={"label": "频数"}, binCount=4),
                chart("histogram", "签收耗时分布", "签收耗时",
                      [{"label": "样本", "samples": [1.1, 1.5, 1.9, 2.5, 2.8, 3.1, 3.6, 4.9, 5.4]}],
                      y={"label": "频数"}, binCount=4),
                chart("histogram", "小数分界验收", "耗时",
                      [{"label": "样本", "samples": [0.2, 0.29999999999999993, 0.3, 0.4]}],
                      y={"label": "频数", "unit": "单"}, binCount=2),
                chart("histogram", "窄区间验收", "耗时",
                      [{"label": "样本", "samples": [123.4, 123.4000002, 123.4000005, 123.4000007, 123.400001]}],
                      y={"label": "频数"}, binCount=2),
            ]},
            chart("heatmap", "区域满意度", "时段", [{"label": "评分", "unit": "分", "cells": [
                [1, 1, 9], [0, 1, None], [1, 0, 3], [0, 0, 0],
            ]}], y={"label": "区域"}, categories=["上午", "晚上", "夜班"], yCategories=["甲区", "乙区"]),
            chart("pie", "配比构成", "分类", [{"label": "吨数", "values": [1, None, 3]}],
                  y={"label": "重量", "unit": "吨"}, categories=["材料乙", "材料丙", "材料甲"]),
            chart("ring", "比例圆环", "分类", [{"label": "吨数", "values": [3, 1, None, 0]}],
                  y={"label": "重量", "unit": "吨"}, categories=["材料甲", "材料乙", "材料丙", "材料丁"]),
            chart("heatmap", "非法单元不展示", "日期", [{"label": "评分", "cells": [[4, 0, 8]]}],
                  categories=["周一", "周二"], yCategories=["甲区", "乙区"]),
            chart("boxplot", "两处养护分布", "区域", [{"label": "耗时", "boxes": [
                [1, 2, 3, 5, 8], [2, 2, 4, 7, 10],
            ]}], y={"label": "耗时", "unit": "分钟"}, categories=["甲区", "乙区"]),
            chart("line", "连续时间缺值", "日", [{"label": "值", "values": [3, 6, None, 7, 8]}],
                  categories=["一日", "二日", "三日", "四日", "五日"]),
            chart("area", "投入面积", "月份", [{"label": "投入", "values": [3, 4, 7]}],
                  categories=["一月", "二月", "三月"]),
            chart("bar", "分类柱状", "月份", [{"label": "件数", "values": [4, 7, 1]}],
                  categories=["一月", "二月", "三月"]),
            chart("scatter", "检测散点", "分钟", [{"label": "读数", "points": [[1, 8], [3, 16], [13, 42]]}]),
            {"type": "vstack", "children": [
            chart("line", "四十年年度观测", "年份", [
                {"label": "年度值", "points": [[1986 + i, None if i == 12 else i * 10 - 40] for i in range(40)]},
            ], y={"label": "观测", "unit": "次"}),
            chart("funnel", "订单阶段转化", "阶段", [{"label": "订单", "values": [2400, 960, 240, 0]}],
                  y={"label": "订单量", "unit": "单"}, categories=["浏览", "意向", "提交", "支付"]),
            chart("funnel", "签收阶段转化", "阶段", [{"label": "订单", "values": [120, 108, 96, 90]}],
                  y={"label": "订单量", "unit": "单"}, categories=["下单", "完成备货", "已发运", "已签收"]),
            chart("waterfall", "利润桥接", "项目", [{"label": "金额", "values": [0.1, 0.2, -1.3, 0, 2]}],
                  y={"label": "累计利润", "unit": "万元"}, categories=["期初", "增收", "冲销", "持平", "结转"]),
            chart("sankey", "物流流向", "环节", [{"label": "数量", "unit": "吨", "links": [
                [0, 1, 20], [0, 3, 10], [1, 2, 15], [1, 3, 5],
            ]}], graphNodes=["仓库", "分拨", "终点", "缓冲"]),
            chart("relation", "协作关系", "参与方", [{"label": "次数", "unit": "次", "links": [
                [0, 1, 4], [1, 2, 2], [2, 0, 7],
            ]}], graphNodes=["甲队", "乙队", "丙队"]),
            chart("treemap", "费用层级", "分组", [{"label": "费用", "tree": [
                {"label": "工程", "children": [{"label": "人工", "value": 0.1}, {"label": "材料", "value": 0.2}]},
                {"label": "运营", "children": [{"label": "服务", "value": 1}, {"label": "材料", "value": 2}]},
            ]}], y={"label": "费用", "unit": "万元"}),
            chart("sankey", "循环的流量图不展示", "环节",
                  [{"label": "数量", "links": [[0, 1, 3], [1, 0, 2]]}], graphNodes=["甲处", "乙处"]),
            ]},
        ]},
    }


def histogram_boundary():
    layout = chart("histogram", "循环小数分界", "耗时",
                   [{"label": "样本", "samples": [0, 0.3333333, 0.3333333333333333, 1]}],
                   y={"label": "频数", "unit": "单"}, binCount=3)
    return "三组样本分布。\n\n" + json.dumps(
        {"component": {"type": "panel", "title": "循环小数分界", "layout": layout}}, ensure_ascii=False,
    )


def tree_budget():
    large = {"label": "主体", "value": 9_000_000_000_000_000}
    first = {"label": "补差甲", "value": 0.5}
    second = {"label": "补差乙", "value": 0.5}
    layout = chart("treemap", "对照层级预算", "项目",
                   [{"label": "预算", "tree": [
                       {"label": "扁平总计", "children": [large, first, second]},
                       {"label": "分层总计", "children": [
                           {"label": "小计", "children": [large, first]}, second,
                       ]},
                   ]}], y={"label": "金额", "unit": "元"})
    return "同一组预算分层对照。\n\n" + json.dumps(
        {"component": {"type": "panel", "title": "对照层级预算", "layout": layout}}, ensure_ascii=False,
    )


def multi_series_readout():
    line = chart("line", "两班检测", "时长", [
        {"label": "甲班", "points": [[1, 8], [3, None]]},
        {"label": "乙班", "points": [[1, 11], [3, 16]]},
    ], y={"label": "读数", "unit": "次"})
    line["x"]["unit"] = "分钟"
    component = {"type": "panel", "title": "两班读数", "layout": line}
    return json.dumps({"body": "保留两班各自的读数。", "component": component}, ensure_ascii=False)


def composition():
    months = ["一月", "二月", "三月", "四月"]
    revenue = chart("line", "营业额走势", "月份", [
        {"label": "营业额", "values": [82, 97, 94, 115]},
    ], categories=months, y={"label": "营业额", "unit": "万元"})
    orders = chart("bar", "订单数量", "月份", [
        {"label": "订单", "values": [160, 175, 152, 201]},
    ], categories=months, y={"label": "订单", "unit": "单"})
    table = {"type": "table", "title": "渠道明细", "select": "row", "columns": ["渠道", "金额（万元）"],
             "rows": [["自营", "62"], ["合作", "34"], ["其他", "19"]]}
    mix = chart("ring", "四月渠道构成", "渠道", [
        {"label": "金额", "values": [62, 34, 19]},
    ], categories=["自营", "合作", "其他"], y={"label": "金额", "unit": "万元"})
    sensitivity = chart("line", "接下来六个月的新增收入", "月", [
        {"label": "新增收入", "values": {"each": "month", "from": 1, "to": 6, "step": 1,
                                     "expr": "month * growth"}},
    ], y={"label": "新增收入", "unit": "万元"})
    flow = {"type": "diagram", "kind": "flow", "title": "复盘流程",
            "nodes": [{"id": "read", "label": "核对口径"}, {"id": "compare", "label": "对照渠道"}],
            "edges": [{"from": "read", "to": "compare"}]}
    return (
        "四月营业额达 **115 万元**。先看营业额和订单有没有同向变化。\n\n"
        + json.dumps({"component": {"type": "panel", "title": "门店经营复盘", "layout": {
            "type": "vstack", "children": [
                {"type": "grid", "columns": 3, "children": [
                    {"type": "metric", "label": "四月营业额", "value": 115, "unit": "万元"},
                    {"type": "metric", "label": "四月订单", "value": 201, "unit": "单"},
                    {"type": "metric", "label": "较一月增长", "value": .402, "format": {"style": "percent", "digits": 1}},
                ]},
                {"type": "group", "title": "规模和需求", "children": [
                    {"type": "row", "children": [revenue, orders]},
                    {"type": "text", "tone": "muted", "text": "两张图的月份一致，单位分别为万元和单。"},
                ]},
                {"type": "group", "title": "四月收入来源", "children": [
                    {"type": "grid", "columns": 3, "children": [mix, table]},
                ]},
                flow,
            ],
        }}}, ensure_ascii=False)
        + "\n\n接下来只改变每月净增，看看半年后的差异。\n\n"
        + json.dumps({"component": {"type": "panel", "title": "收入敏感性试算", "state": [
            {"name": "growth", "kind": "number", "label": "每月净增", "default": 5,
             "min": 2, "max": 10, "step": 1, "unit": "万元"},
        ], "layout": {"type": "row", "children": [
            {"type": "group", "title": "试算参数", "children": [{"type": "slider", "bind": "growth"}]},
            sensitivity,
        ]}}}, ensure_ascii=False)
        + "\n\n这里只演示净增变化，不作为预测。"
    )


def bars():
    long_labels = ["华东地区线上零售渠道", "华北地区线下门店渠道", "西南地区企业团购渠道",
                   "华南地区跨境电商渠道", "东北地区社区配送渠道", "西北地区合作伙伴渠道"]
    cases = [
        ("六个地区的渠道表现", long_labels, [("渠道", [12, 18, 22, 15, 9, 13])],
         {"horizontal": True, "select": "point"}),
        ("短类别渠道表现", ["华东", "华北", "西南"], [("渠道", [12, 18, 22])],
         {"horizontal": True}),
        ("可换行渠道表现", ["华东地区大型商场线上零售渠道", "华北地区社区综合线下门店渠道", "西南地区跨城市企业团购服务渠道"], [("渠道", [12, 18, 22])], {"horizontal": True}),
        ("专注时间", ["周一", "周二", "周三", "周四", "周五"], [("专注", [2, 4, 3, 5, 6])], {"palette": "orange", "unit": "小时", "highlight": 4}),
        ("项目投入", ["产品研究与需求优先级梳理", "界面设计与跨设备检查", "测试验证"], [("投入", [6, 4, 2])], {"horizontal": True, "unit": "小时"}),
        ("交付对比", ["甲", "乙", "丙"], [("计划", [6, 4, 6]), ("实绩", [4, 2, 6])], {"unit": "台"}),
        ("任务构成", ["甲", "乙", "丙"], [("完成", [4, 2, 4]), ("待处理", [2, 2, 4])], {"stack": True, "unit": "项"}),
        ("预算增减", ["一月", "二月", "三月", "四月"], [("预算变化", [4, -2, 2, -4])], {"unit": "万元"}),
        ("月度到访", [f"{month}月" for month in range(1, 13)], [("次数", [2, 4, 3, 5, 6, 4, 3, 5, 7, 6, 4, 5])], {"palette": "teal", "unit": "次"}),
        ("采样完成数", ["一", "二", "三", "四"], [("已完成", [4, 0, None, 6])], {"palette": "orange", "unit": "项"}),
        ("专注记录", ["周一", "周二", "周三"], [("专注", [2, 6, 4])], {"palette": "orange", "unit": "小时", "select": "point"}),
        ("暂无观测", ["周一", "周二"], [("次数", [None, None])], {}),
        ("各仓发货量", ["北区", "东区", "南区", "西区"], [("本周发货", [480, 720, 360, 600])], {"unit": "件", "highlight": 1}),
    ]
    return [
        {"kind": "tool", "name": "deliver_bar_chart", "args": {
            "body": "柱状图验收。", "title": title, "tail": "",
            "unit": fields.get("unit", ""), "categories": categories,
            "series": [{"label": key, "values": values} for key, values in series], **fields,
        }}
        for title, categories, series, fields in cases
    ] + [
        json.dumps({"body":"本月维修支出合计 36 万元。", "component":{"type":"panel", "title":"支出构成", "layout":
            chart("pie", "维修支出构成", "分类", [{"label":"支出", "values":[18, 12, 6]}],
                  y={"label":"支出", "unit":"万元"}, categories=["备件", "人工", "运输"])}}, ensure_ascii=False),
        {"kind": "tool", "name": "deliver_flowchart", "args": {
            "body": "资料齐备就分派，否则补充后复核。", "title": "工单分派流程", "lanes": 2,
            "nodes": [{"id": "submit", "label": "提交工单", "rank":0, "lane":0, "shape": "terminal"},
                      {"id": "check", "label": "资料齐全？", "rank":1, "lane":0, "shape": "decision"},
                      {"id": "dispatch", "label": "分派处理", "rank":2, "lane":0, "shape": "terminal"},
                      {"id": "fill", "label": "补充资料", "rank":1, "lane":1, "shape": "process"}],
            "edges": [{"source": "submit", "target": "check"}, {"source": "check", "target": "dispatch", "label": "是"},
                      {"source": "check", "target": "fill", "label": "否"}, {"source": "fill", "target": "check", "label": "复核"}],
            "tail": "",
        }},
    ]



def narrow_legend():
    spec = chart("ring", "跨境结算份额", "区域",
                 [{"label": "结算金额", "values": [1234567890123456, 123456789012345]}],
                 y={"label": "金额", "unit": "USD-constant-2020-dollar"},
                 categories=["亚太直接渠道收入", "其他渠道收入"])
    return json.dumps({"body":"跨境渠道结算对照。","component":{"type":"panel","title":"结算对照","layout":spec}},
                      ensure_ascii=False)


def reading_polish():
    bar = chart("bar", "专注时间", "日期",
                [{"label": "专注时间", "values": [2, 4, 3, 5, 6]}],
                categories=["周一", "周二", "周三", "周四", "周五"],
                palette="orange", highlight=4, y={"label": "时长", "unit": "小时"})
    table = {"type": "table", "title": "项目报价对照", "select": "row",
             "columns": ["供应商", "报价（万元）", "交付范围"],
             "rows": [["东湾设备", "18", "逐批验收"],
                      ["滨浦工程", "18", "厂门交货，不含安装服务且保留完整验收条款"],
                      ["西湖运维", "22", "现场联调与项目结束后的维护"],
                      ["远海工程", "-1.5", "预付款抵扣"],
                      ["新桥建设", "−12.5", "已确认的合同返款"]]}
    def reply(body, panel_title, layout):
        return json.dumps({"body":body, "component":{"type":"panel", "title":panel_title, "layout":layout}},
                          ensure_ascii=False)
    return [reply("## 周五专注时间最长\n\n周五达到 **6 小时**，是本周最高。","本周专注",bar),
            reply("这几家的报价需按交付范围一起看。","报价对照",table),
            "已核对选中的报价。",
            "\n\n".join(
                f"第 {index} 段。"
                + "同一篇长回答会随窗口重新换行，读者应该保持在当前章节。" * (12 if index == 8 else 3)
                for index in range(1, 19)
            ) + "\n\n长回复验收结束。"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--coordinate-visual", action="store_true")
    parser.add_argument("--composition", action="store_true")
    parser.add_argument("--bars", action="store_true")
    parser.add_argument("--reading-polish", action="store_true")
    parser.add_argument("--scroll-performance", action="store_true")
    parser.add_argument("--intent-workspace", action="store_true")
    parser.add_argument("--workflow-recovery", action="store_true")
    parser.add_argument("--intent-composition", action="store_true")
    parser.add_argument("--surface-orchestration", action="store_true")
    parser.add_argument("--execution-scene", action="store_true")
    parser.add_argument("--matrix", choices=("data", "engineering", "interaction"))
    parser.add_argument("--solo-charts", choices=("cartesian", "distribution", "engineering"))
    parser.add_argument("--pairs", choices=("statistical", "mixed", "engineering"))
    args = parser.parse_args()
    data = args.data_dir.resolve()
    data.mkdir(parents=True)
    if args.coordinate_visual:
        from coordinate_visual_fixture import replies
        responses = replies()
    elif args.solo_charts:
        from solo_chart_fixtures import build
        responses, manifest = build(args.solo_charts)
        (data / "solo-chart-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    elif args.execution_scene or args.surface_orchestration:
        responses = []
    elif args.intent_composition:
        responses = [
            {"kind":"tool", "name":"present_workspace", "args":{"view":"compare_results"}},
            "让已有的图和数据互相对照。",
            {"kind":"tool", "name":"present_workspace", "args":{"view":"stack_results"}},
            "改为从上到下阅读。",
            {"kind":"tool", "name":"present_workspace", "args":{"view":"compare_results"}},
            "换回并排布局。",
        ]
    elif args.workflow_recovery:
        responses = [
            "已保留查找历史和对比的两个要求。",
            {"kind": "http_error", "status": 400},
            "已在原筛选条件下补齐这条追问。",
            {"kind": "cutoff", "text": "这段来自断线前已经收到的内容。",
             "await_cutoff": lambda: time.sleep(0.6)},
            "已补齐上次断线后的完整结论。",
        ]
    elif args.intent_workspace:
        responses = [
            {"kind":"text", "text":"同比是和去年同期比较。", "delay":0.9},
            "环比是和上一个统计周期比较。",
            "口径要用同样的区间，不能把单月和季度放在一起。",
            {"kind":"tool", "name":"present_workspace", "args":{"view":"sources"}},
            "可以核对当前视图的记录。",
            {"kind":"tool", "name":"present_workspace", "args":{"view":"sources"}},
            "这条数据的出处可以在当前工作台核对。",
            "十二月的原表金额为 150。",
            *([] if os.getenv("YUNYI_INTENT_BASELINE") == "1" else [
                {"kind": "cutoff", "text": "原表中有三条数据已经核对。",
                 "await_cutoff": lambda: time.sleep(0.6)},
                "已完成原表核对。",
            ]),
            "护城河是企业抵抗竞争的能力。",
        ]
    elif args.scroll_performance:
        responses = [reading_polish()[0], {"kind": "text", "text": "正在输出滚动验收回复。", "delay": 3}]
    elif args.reading_polish:
        responses = reading_polish()
    elif args.bars:
        responses = bars()
    elif args.pairs:
        from pair_fixtures import build
        responses, manifest = build(args.pairs)
        (data / "pair-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    elif args.matrix:
        responses = importlib.import_module(f"matrix_{args.matrix}").replies()
    elif args.composition:
        responses = [composition()]
    elif os.getenv("YUNYI_STATISTICS_SEQUENCES_ONLY") == "1":
        responses = [sequence_audit()]
    elif os.getenv("YUNYI_STATISTICS_LEGEND_ONLY") == "1":
        responses = [narrow_legend()]
    else:
        responses = [
            "统计图如下。\n\n" + json.dumps({"component": panel()}, ensure_ascii=False), multi_series_readout(), histogram_boundary(), tree_budget(),
        ]
    def background_response(request):
        # Discovery is tested separately. Its non-streaming calls must not take a
        # scripted answer away from the foreground streaming chart interaction.
        if not request.get("stream"):
            return {"kind": "text", "text": "[]"}
        return None

    def orchestration_response(request):
        content = str(request["messages"][-1].get("content", ""))
        if request.get("stream"):
            last = request["messages"][-1]
            if last.get("role") == "tool" and "已登记对照材料" in content:
                return {"kind": "text", "text": "对照结论：转换成本越高，客户越不愿迁移。"}
            if "说明转换成本" in content:
                tool = next(item["function"] for item in request["tools"] if item["function"]["name"] == "present_companion")
                assert "护城河五类壁垒.html" in tool["description"]
                import re
                index = int(re.search(r'"index": (\d+), "title": "护城河五类壁垒.html"', tool["description"])[1])
                return {"kind": "tool", "name": "present_companion", "args": {"index": index, "placement": "compare"}}
            if "什么是转换成本" in content:
                assert all(item["function"]["name"] != "present_companion" for item in request.get("tools", []))
                return {"kind": "text", "text": "换供应商要付出的代价就是转换成本。"}
        if content.startswith("你只选择云仪内"):
            data = json.loads(content[content.index("{\"request\""):])
            index = next(row["index"] for row in data["candidates"] if "护城河" in row["title"])
            return {"kind": "text", "text": json.dumps({"index":index,"placement":"compare"})}
        if content.startswith("你只调整工作内容"):
            return {"kind": "text", "text": "stack"}
        return background_response(request)

    def work_scene_response(request):
        if (background := background_response(request)) is not None:
            return background
        messages = request.get("messages", [])
        last = messages[-1] if messages else {}
        if last.get("role") == "tool":
            return {"kind":"text", "text":"本轮成果已经登记。研究口径见 [示例资料](https://example.test/trusted-methods)。"}
        question = str(next((m.get("content") for m in reversed(messages) if m.get("role") == "user"), ""))
        # Match the active JSON field instead of allowing history to consume a scripted reply.
        import re
        matches = re.findall(r'"问题"\s*:\s*"([^"]+)"', question)
        current = matches[-1] if matches else question
        if "短视频稿" in current:
            assert "用户当前工作现场" in question, "续作不能在无关任务下执行"
            return {"kind":"tool", "name":"create_text_artifact", "args":{
                "name":"短视频稿-v2.md","content":"# 短视频稿\n\n第二版：保留出处，用具体案例解释。"}}
        if "独立核对乙" in current:
            return {"kind":"http_error","status":400}
        if "独立核对甲" in current:
            return {"kind":"text","text":"甲项已查完；保留它的结果。"}
        if "晚餐" in current:
            return {"kind":"text","text":"这条闲聊与原研究独立。"}
        if "测试行业研究" in current:
            def released(_index):
                target = data / "finish-research"
                until = time.monotonic() + 45
                while not target.exists() and time.monotonic() < until:
                    time.sleep(.025)
                return target.exists()
            payload = json.dumps({"name":"研究报告-v1.md","content":"# 行业研究\n\n第一版：样例证据。"},ensure_ascii=False)
            return {"kind":"gated_tool","name":"create_text_artifact","fragments":[payload],"await_advance":released}
        return {"kind":"text","text":"未预设的测试回合。"}

    steps = [{"kind": "text", "text": reply} if isinstance(reply, str) else reply for reply in responses]
    with FakeProvider("openai", steps,
                      extra_response=(orchestration_response if args.surface_orchestration else work_scene_response if args.execution_scene else background_response
                          if args.matrix == "interaction" or args.scroll_performance or args.intent_workspace or args.workflow_recovery or args.intent_composition else None)) as provider:
        with Store(data).connect() as db:
            db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
                       ("delivery-test", "统计验收夹具", "openai", provider.base_url,
                        json.dumps([{"id": "fake", "context_window": 262144}])))
            save_setting(db, "model", {"id": "delivery-test", "model": "fake"})
            save_setting(db, "vault", "delivery-fixture")
            if args.scroll_performance:
                for index in range(1, 50):
                    question = message(db, "用户", f"滚动验收问答 {index}")
                    message(db, "云仪", f"滚动验收记录 {index}。"
                            + "\n\n".join(["普通长对话的历史段落。" * 10] * 4), reply_to=question)
            if not args.composition:
                # 第二问也走真实对话；本组不让异步记忆抽取消耗顺序固定的 HTTP 回答。
                save_setting(db, "memory_learning_cursor", 2**53 - 1)
        if args.surface_orchestration:
            import runpy
            from yunyi_core.resources import Resources
            store = Store(data)
            resources = Resources(store)
            with store.connect() as db:
                root = message(db, "用户", "做一个护城河五类壁垒网页")
                reply_id = message(db, "云仪", "分析材料已备好。", reply_to=root)
            resources.register_for_message(reply_id, (
                '<!doctype html><title>护城河五类壁垒</title><h1>护城河五类壁垒</h1>'
                '<label>研究笔记<input aria-label="研究笔记"></label><div style="height:900px">案例</div>'
            ).encode(), "护城河五类壁垒.html", source="assistant")
            pdf = runpy.run_path(str(Path(__file__).with_name("seed-resources.py")))["pdf_three_pages"]()
            resources.register_for_message(reply_id, pdf, "研究原文.pdf", source="assistant")
        # 通用浏览器核心入口要求该记录，统计场景不下载 PDF。
        origin = provider.base_url.removesuffix("/v1")
        (data / "delivery-fixture.json").write_text(json.dumps({"pdf": origin + "/delivery.pdf"}), encoding="utf-8")
        print("ready", flush=True)
        sys.stdin.read()


if __name__ == "__main__":
    main()
