import json

from yunyi_core.agent.visual_delivery import ChartNarrativeSection, chart_narrative
from yunyi_core.agent.desktop_composition import desktop_viewport_guidance


def section():
    return {
        "heading": "财报解读", "relation": "composition",
        "figures": ["营收", "净利润", "现金流"], "takeaway": "先看利润", "explanation": "详细分析在后。",
        "placements": [
            {"item": "净利润", "col": 1, "span": 8, "row": 1, "rows": 2},
            {"item": "$reading", "col": 9, "span": 4, "row": 1, "rows": 1, "treatment": "open"},
            {"item": "现金流", "col": 9, "span": 4, "row": 2, "rows": 1},
            {"item": "营收", "col": 1, "span": 5, "row": 3, "rows": 1},
        ]
    }


def marker(body):
    return json.loads(body.split("<!-- yunyi-figures:", 1)[1].split("-->", 1)[0].strip())


def test_structure_is_located_before_details_and_keeps_model_cell_order():
    raw = section()
    body = chart_narrative("规模和质量要分开看。", [ChartNarrativeSection(**raw)], raw["figures"])
    assert marker(body)["placements"] == raw["placements"]
    assert body.index("规模和质量") < body.index("yunyi-figures") < body.index("详细分析")
    assert "1024 × 640" in desktop_viewport_guidance({"width": 1024, "height": 640})
    assert not desktop_viewport_guidance(None)


def test_overlap_or_unavailable_member_never_drops_confirmed_data_or_explanation():
    raw = section()
    case = ChartNarrativeSection(**raw)
    partial = marker(chart_narrative("开场。", [case], raw["figures"][:2]))
    assert partial["relation"] == "sequence" and partial["figures"] == raw["figures"][:2]
    raw["placements"][1]["col"] = 8
    body = chart_narrative("开场。", [ChartNarrativeSection(**raw)], raw["figures"])
    assert marker(body)["relation"] == "sequence"
    assert "placements" not in marker(body) and body.endswith("详细分析在后。")
