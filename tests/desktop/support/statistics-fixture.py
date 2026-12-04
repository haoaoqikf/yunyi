"""已知数值经真实核心校验和 ECharts 渲染的受控 HTTP 夹具。"""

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
