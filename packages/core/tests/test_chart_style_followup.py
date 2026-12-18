from copy import deepcopy

import pytest

from yunyi_core.chart_style import apply_style, style_intent
from yunyi_core.components import normalized_component
from yunyi_core.direct_charts import compile_direct_charts
from yunyi_core.errors import UserError
from yunyi_core.storage import message


def chart(title, values, series="甲公司"):
    return normalized_component({"type":"panel", "title":title, "layout":{
        "type":"chart","kind":"bar","title":title,"x":{"label":"季度"},"y":{"label":title,"unit":"亿元"},
        "categories":["Q1","Q2"],"series":[{"label":series,"values":values}],"select":"point",
    }})


def test_changing_appearance_never_changes_shape_or_numbers():
    original = [chart("营收", [7, 9]), chart("净利润", [4, 5]), chart("经营现金流",[7, 12],"乙公司")]
    edited, titles = apply_style(original, "只把净利润换成橙色，其他别动。")
    assert titles == ["净利润"]
    assert edited[1]["layout"].pop("appearance") == {"color":"orange"}
    assert edited == original
    mapped, titles = apply_style(original, "整份报告里甲公司用蓝色。")
    assert titles == ["营收", "净利润"]
    assert all(item["layout"]["appearance"]["colors"] == {"甲公司":"blue"} for item in mapped[:2])
    assert mapped[-1] == original[-1]
    faded, _ = apply_style(mapped, "把净利润换成橙色")
    assert faded[1]["layout"]["appearance"] == {"colorBy":"series", "color":"orange"}
    assert faded[0] == mapped[0]
    assert style_intent("把营收换成橙色，然后分析季节性") is None
    with pytest.raises(UserError, match="匹配到多张图"):
        apply_style(original, "把这张图换成橙色")
    focused, titles = apply_style(original, "这张图换成#2763b0", block=0)
    assert titles == ["营收"] and focused[0]["layout"]["appearance"]["color"] == "#2763B0"


def test_direct_color_uses_literal_data_without_a_model():
    direct = compile_direct_charts("周一12单、周二18单，画柱状图，用青绿色，不联网。")
    assert direct[0]["layout"]["appearance"] == {"color":"teal"}
    assert direct[0]["layout"]["series"][0]["values"] == [12,18]
    assert compile_direct_charts("周一12单、周二18单，画柱状图，用青绿色，同时分析业绩。") is None


def test_style_rpc_retains_message_identity_sources_and_chart_anchors(tmp_path, vault):
    from yunyi_core.service import Service

    app = Service(tmp_path / "style", lambda *_: None, vault)
    try:
        original = [chart("营收", [7, 9]), chart("净利润", [4,5])]
        original[0]["after"] = 2
        original[1]["after"] = 7
        with app.store.connect() as db:
            mid = message(db, "用户", "比较营收和净利润")
            answer = message(db, "云仪", "分析\n\n及明细", reply_to=mid,
                             detail={"components":original,"sources":[mid],"visual_plan":["营收","净利润"]})
        result = app.chat.chart_style(answer, "净利润改成橙色")
        assert result == {"handled":True,"changed":["净利润"]}
        reply = app.timeline()["messages"][-1]
        assert reply["id"] == answer and reply["body"] == "分析\n\n及明细"
        edited = deepcopy(reply["detail"]["components"])
        assert edited[1]["layout"].pop("appearance") == {"color":"orange"}
        assert edited == original
        assert reply["detail"]["visual_plan"] == ["营收","净利润"]
        assert reply["detail"]["sources"] == [mid]
        with app.store.connect() as db:
            assert db.execute("SELECT count(*) FROM agent_run").fetchone()[0] == 0
    finally:
        app.close()
