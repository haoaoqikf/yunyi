"""为 231 组图形排版检查提供 15 种稳定、非空的统计图数据。"""


def _axis(label, unit=None):
    return {"label": label, **({"unit": unit} if unit else {})}


def _chart(kind, title, x, y, series, **properties):
    return {"type": "chart", "kind": kind, "title": title, "x": x, "y": y,
            "series": series, "select": "point", **properties}


def figures():
    """每次返回全新节点，调用方可添加分组前缀，不污染其他用例。"""
    months = ["一月", "二月", "三月", "四月"]
    shops = ["北区仓", "南区仓", "东区仓"]
    return {
        "line": _chart("line", "每日平均处理时长", _axis("上线后", "天"), _axis("平均处理时长", "分钟"),
                       [{"label": "处理时长", "points": [[1, 27], [3, 23], [5, None], [7, 19], [10, 14]]}]),
        "bar": _chart("bar", "各仓实际发运", _axis("仓库"), _axis("发运数量", "单"),
                      [{"label": "发运数量", "values": [54, 89, 68]}], categories=shops),
        "area": _chart("area", "每月累计配送", _axis("月份"), _axis("累计配送", "百单"),
                       [{"label": "累计配送", "values": [12, 24, 41, 59]}], categories=months),
        "scatter": _chart("scatter", "运距与签收时长", _axis("运距", "公里"), _axis("签收时长", "小时"),
                          [{"label": "签收样本", "points": [[6, 1.2], [14, 2.8], [22, 2.1], [35, 4.3], [49, 5.2]]}]),
        "pie": _chart("pie", "配送类型占比", _axis("配送类型"), _axis("订单量", "单"),
                      [{"label": "订单量", "values": [47, 33, 20]}], categories=["当日达", "次日达", "普通配送"]),
        "ring": _chart("ring", "运费构成", _axis("费用项"), _axis("支出", "万元"),
                       [{"label": "运费支出", "values": [16, 10, 4]}], categories=["干线", "末端", "临时调度"]),
        "mixed": _chart("mixed", "月度实际与计划", _axis("月份"), _axis("发运数量", "百单"), [
            {"label": "实际发运", "kind": "bar", "values": [15, 18, 16, 22]},
            {"label": "计划发运", "kind": "line", "values": [16, 16, 19, 20]},
        ], categories=months),
        "histogram": _chart("histogram", "签收耗时分布", _axis("签收耗时", "小时"), _axis("样本数", "单"),
                            [{"label": "签收耗时", "samples": [1.1, 1.5, 1.9, 2.5, 2.8, 3.1, 3.6, 4.9, 5.4]}], binCount=4),
        "heatmap": _chart("heatmap", "不同仓库的班次负荷", _axis("时段"), _axis("仓库"), [
            {"label": "待处理", "unit": "单", "cells": [
                [0, 0, 15], [1, 0, 29], [2, 0, 17], [0, 1, 9], [1, 1, 12],
                [2, 1, None], [0, 2, 11], [1, 2, 18], [2, 2, 8],
            ]},
        ], categories=["上午", "下午", "晚班"], yCategories=shops),
        "boxplot": _chart("boxplot", "各仓备货耗时分布", _axis("仓库"), _axis("备货耗时", "分钟"),
                          [{"label": "备货样本", "boxes": [[4, 8, 11, 14, 21], [6, 12, 15, 18, 25], [3, 7, 9, 13, 20]]}],
                          categories=shops),
        "funnel": _chart("funnel", "发运环节转化", _axis("环节"), _axis("订单数量", "单"),
                         [{"label": "订单数量", "values": [120, 108, 96, 90]}],
                         categories=["下单", "完成备货", "已发运", "已签收"]),
        "waterfall": _chart("waterfall", "待处理订单净变化", _axis("变动项"), _axis("累计待处理", "单"),
                            [{"label": "订单变化", "values": [26, 16, -13, -4]}],
                            categories=["期初", "新入队", "已发运", "退单"]),
        "sankey": _chart("sankey", "跨仓订单配送流向", _axis("配送节点"), _axis("转运订单", "单"),
                         [{"label": "转运订单", "links": [[0, 1, 42], [0, 2, 25], [1, 3, 42], [2, 3, 25]]}],
                         graphNodes=["发运中心", "北区仓", "南区仓", "签收站"]),
        "relation": _chart("relation", "仓库间协作关系", _axis("协作仓库"), _axis("转运量", "单"),
                           [{"label": "协作转运", "links": [[0, 1, 7], [1, 2, 3], [2, 0, 4]]}],
                           graphNodes=shops),
        "treemap": _chart("treemap", "运费明细层级", _axis("费用层级"), _axis("支出", "万元"),
                          [{"label": "支出", "tree": [
                              {"label": "干线", "children": [{"label": "整车", "value": 12}, {"label": "零担", "value": 4}]},
                              {"label": "末端", "children": [{"label": "站点", "value": 7}, {"label": "上门", "value": 3}]},
                              {"label": "临时调度", "value": 4},
                          ]}]),
    }
