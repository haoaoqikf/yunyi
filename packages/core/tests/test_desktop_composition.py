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


def test_all_six_skeletons_and_positions():
    cases = {
        "reading": [(1, 12, 1), (1, 12, 2), (1, 12, 3), (1, 12, 4)],
        "focus": [(9, 4, 1), (1, 8, 1), (9, 4, 2), (9, 4, 3)],
        "comparison": [(1, 4, 1), (5, 4, 1), (9, 4, 1), (1, 12, 2)],
        "evidence": [(1, 7, 1), (8, 5, 1), (1, 6, 2), (7, 6, 2)],
        "overview": [(1, 12, 1), (1, 6, 2), (7, 3, 2), (10, 3, 2)],
        "radial": [(5, 4, 1), (1, 4, 1), (9, 4, 1), (3, 8, 2)],
    }
    for name, expected in cases.items():
        raw = section()
        del raw["relation"], raw["placements"]
        raw.update(skeleton=name, explanation="正文😀，以及下一段。\n\n第二段。")
        body = chart_narrative("开场", [ChartNarrativeSection(**raw)], raw["figures"])
        result = marker(body)
        assert result["skeleton"] == name
        assert [(p["col"], p["span"], p["row"]) for p in result["placements"]] == expected
        assert body.count(raw["explanation"]) == 1
        if name == "evidence":
            assert result["proseLength"] == len(raw["explanation"])
        else:
            assert "proseLength" not in result


def test_incomplete_group_does_not_move_evidence_and_invalid_override_uses_skeleton():
    raw = section()
    raw["skeleton"] = "evidence"
    raw["placements"][1]["col"] = 8
    sec = ChartNarrativeSection(**raw)
    result = marker(chart_narrative("开场", [sec], raw["figures"]))
    assert result["placements"][0]["item"] == "$reading"
    assert result["placements"][0]["col"] == 1
    partial = marker(chart_narrative("开场", [sec], raw["figures"][:2]))
    assert partial["relation"] == "sequence"
    assert "skeleton" not in partial and "proseLength" not in partial


def test_evidence_without_short_caption_can_reserve_region_before_charts():
    raw = section()
    for name in ["relation", "placements", "takeaway"]:
        del raw[name]
    raw["skeleton"] = "evidence"
    from yunyi_core.agent.visual_delivery import progressive_chart_group
    body, parts = progressive_chart_group({"summary": "开场", "sections": [raw]})
    assert not parts
    assert marker(body)["proseLength"] == len(raw["explanation"])
    assert len(marker(body)["placements"]) == 4
