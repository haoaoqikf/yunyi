"""已知数值经真实核心校验与 OpenUI、ECharts 双方呈现的受控 HTTP 夹具。"""

import argparse
import json
from pathlib import Path
import sys

from yunyi_core.storage import Store, save_setting

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "packages/core/tests"))
from fixtures.fake_provider import FakeProvider


def chart(kind, title, x, series, **fields):
    return {"type": "chart", "kind": kind, "title": title, "x": {"label": x},
            "series": series, "select": "point", **fields}


def panel():
    return {
        "type": "panel", "title": "统计方式验收",
        "layout": {"type": "vstack", "children": [
            chart("line", "不等间隔检测", "小时", [{"label": "检查值", "points": [
                [1, 8], [2, None], [10, 18], [12, 17],
            ]}], y={"label": "浓度", "unit": "毫克"}),
            chart("mixed", "预估与实测", "日期", [
                {"label": "实测", "kind": "bar", "values": [5, 0, 6]},
                {"label": "预估", "kind": "line", "values": [4, None, 8]},
            ], y={"label": "产量", "unit": "吨"}, categories=["甲日", "乙日", "丙日"]),
            chart("histogram", "处理时长分布", "耗时区间",
                  [{"label": "样本", "samples": [0, 1, 1, 2, 3, 4, 4]}],
                  y={"label": "频数"}, binCount=4),
            chart("heatmap", "区域满意度", "时段", [{"label": "评分", "unit": "分", "cells": [
                [0, 0, 0], [1, 0, 3], [0, 1, None], [1, 1, 9],
            ]}], y={"label": "区域"}, categories=["上午", "晚上"], yCategories=["甲区", "乙区"]),
            chart("pie", "配比构成", "分类", [{"label": "吨数", "values": [3, 1, None]}],
                  y={"label": "重量", "unit": "吨"}, categories=["材料甲", "材料乙", "材料丙"]),
            chart("ring", "比例圆环", "分类", [{"label": "吨数", "values": [3, 1, None]}],
                  y={"label": "重量", "unit": "吨"}, categories=["材料甲", "材料乙", "材料丙"]),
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
            chart("funnel", "订单阶段转化", "阶段", [{"label": "订单", "values": [2400, 960, 240, 0]}],
                  y={"label": "订单量", "unit": "单"}, categories=["浏览", "意向", "提交", "支付"]),
            chart("waterfall", "利润桥接", "项目", [{"label": "金额", "values": [0.1, 0.2, -1.3, 2]}],
                  y={"label": "累计利润", "unit": "万元"}, categories=["期初", "增收", "冲销", "结转"]),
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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    data = parser.parse_args().data_dir.resolve()
    data.mkdir(parents=True)
    source = json.dumps({"component": panel()}, ensure_ascii=False)
    with FakeProvider("openai", [{"kind": "text", "text": "统计图如下。\n\n" + source}]) as provider:
        with Store(data).connect() as db:
            db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
                       ("delivery-test", "统计验收夹具", "openai", provider.base_url,
                        json.dumps([{"id": "fake", "context_window": 262144}])))
            save_setting(db, "model", {"id": "delivery-test", "model": "fake"})
            save_setting(db, "vault", "delivery-fixture")
        # 通用浏览器核心入口要求该记录，统计场景不下载 PDF。
        origin = provider.base_url.removesuffix("/v1")
        (data / "delivery-fixture.json").write_text(json.dumps({"pdf": origin + "/delivery.pdf"}), encoding="utf-8")
        print("ready", flush=True)
        sys.stdin.read()


if __name__ == "__main__":
    main()
