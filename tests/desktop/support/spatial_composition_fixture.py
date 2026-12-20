"""Two distinct model-authored arrangements for identical synthetic figures."""

import json


def spatial_composition_probes():
    left = [
        {"item": "$reading", "col": 9, "span": 4, "row": 1, "rows": 1},
        {"item": "净利润", "col": 1, "span": 8, "row": 1, "rows": 2},
        {"item": "现金流", "col": 9, "span": 4, "row": 2, "rows": 1},
        {"item": "营收", "col": 1, "span": 5, "row": 3, "rows": 1},
    ]
    right = [
        {"item": "$reading", "col": 1, "span": 4, "row": 1, "rows": 1},
        {"item": "营收", "col": 5, "span": 8, "row": 1, "rows": 2},
        {"item": "净利润", "col": 1, "span": 4, "row": 2, "rows": 1},
        {"item": "现金流", "col": 5, "span": 8, "row": 3, "rows": 1},
    ]
    invalid = [
        {**left[0], "col": 1},
        *left[1:],
    ]
    figures = [("营收", [46, 59, 75]), ("净利润", [8, 10, 13]), ("现金流", [5, 11, 16])]
    for name, placements in (("左", left), ("右", right), ("冲突", invalid)):
        descriptor = json.dumps(
            {
                "figures": [title for title, _ in figures],
                "relation": "composition",
                "takeaway": f"{name}方案：三项样例指标连续增长",
                "note": "比较规模、盈利和回款。",
                "placements": placements,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        yield f"二维空间合成{name}验证", [
            *[
                {
                    "kind": "tool",
                    "name": "deliver_visual",
                    "args": {
                        "title": title,
                        "report": True,
                        "layout": {
                            "type": "chart",
                            "kind": "bar",
                            "select": "point",
                            "x": {"label": "年度"},
                            "y": {"label": "金额", "unit": "亿元"},
                            "categories": ["2022", "2023", "2024"],
                            "series": [{"label": title, "values": values}],
                        },
                    },
                }
                for title, values in figures
            ],
            {
                "kind": "text",
                "text": (
                    f"<!-- yunyi-report -->\n\n# {name}方案财务样例\n\n"
                    f"<!-- yunyi-figures: {descriptor} -->\n\n"
                    f"## {name}方案完整解读\n\n核对图中的三个年度与原始口径，尤其要区分收入和回款。"
                    "\n\n## 资料来源\n\n[样例数据出处](https://example.test/spatial-composition)"
                ),
            },
        ]
