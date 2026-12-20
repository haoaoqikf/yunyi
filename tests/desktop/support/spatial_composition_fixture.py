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


def skeleton_probes():
    from yunyi_core.agent.visual_delivery import ChartNarrativeSection, chart_narrative

    figures = [("净利润", [8, 10, 13]), ("现金流", [5, 11, 16]), ("营收", [46, 59, 75])]
    titles = [title for title, _ in figures]
    for name in ("reading", "focus", "comparison", "evidence", "overview", "radial"):
        section = ChartNarrativeSection(
            heading=f"{name}骨架", skeleton=name, figures=titles,
            takeaway="区别盈利、回款和规模。",
            explanation="这两段用于核对正文和证据的阅读位置。\n\n现金流和利润的口径不同。",
        )
        yield f"骨架验证{name}", [
            *[{"kind": "tool", "name": "deliver_visual", "args": {
                "title": title, "report": True,
                "layout": {"type": "chart", "kind": "bar", "x": {"label": "年度"},
                           "y": {"label": "金额", "unit": "亿元"},
                           "categories": ["2022", "2023", "2024"],
                           "series": [{"label": title, "values": values}]},
            }} for title, values in figures],
            {"kind": "text", "text": chart_narrative("同一份虚构数据。", [section], titles)},
        ]


def viewport_focus_probe():
    from yunyi_core.agent.visual_delivery import ChartNarrativeSection, chart_narrative

    figures = [("净利润", [20, 18, 14]), ("现金流", [25, 22, 19]), ("营收", [100, 120, 130])]
    titles = [title for title, _ in figures]
    section = ChartNarrativeSection(
        heading="利润与现金流", skeleton="focus", figures=titles,
        takeaway="盈利能力减弱，现金流也在下滑。",
        explanation="营收三年增加 30 亿元，但净利润和现金流各减少了 6 亿元。",
    )
    yield "首屏利润样例验证", [
        *[{"kind":"tool","name":"deliver_visual","args":{
            "title":title,"report":True,"layout":{"type":"chart","kind":"line",
                "x":{"label":"年份"},"y":{"label":title,"unit":"亿元"},
                "categories":["2023","2024","2025"],"series":[{"label":title,"values":values}]},
        }} for title,values in figures],
        {"kind":"text","text":chart_narrative("营收增长，利润却连续下滑。",[section],titles)},
    ]
