import json

import pytest

from yunyi_core.components import normalized_component
from yunyi_core.errors import UserError
from yunyi_core.figure_layout import apply_figure_layout, figure_headings, figure_layout_intent
from yunyi_core.storage import message


def card(title, data):
    return normalized_component({"type":"panel", "title":title, "layout":{
        "type":"chart","kind":"bar","title":title,"x":{"label":"季度"},"y":{"label":title,"unit":"亿元"},
        "categories":["Q1","Q2"],"series":[{"label":title,"values":data}],"select":"point",
    }})


def test_checked_layout_operations_are_separate_from_data():
    parts = [card("营收",[6,8]),card("经营现金流",[2,3]),card("净利润",[1,4])]
    width, _ = apply_figure_layout(parts, {}, figure_layout_intent("把营收图放宽一点"))
    moved, _ = apply_figure_layout(parts, width, figure_layout_intent("把经营现金流图移到营收图下面"))
    assert moved == {"widths":{"营收":"wide"},"after":[{"figure":"经营现金流","anchor":"营收"}]}
    with pytest.raises(UserError, match="顺序冲突"):
        apply_figure_layout(parts, moved, figure_layout_intent("营收图移到经营现金流图下面"))
    with pytest.raises(UserError, match="完整图表"):
        apply_figure_layout(parts, moved, figure_layout_intent("把这张图放宽"))
    exact, _ = apply_figure_layout(parts, moved, figure_layout_intent("把这张图缩小"), block=1)
    assert exact["widths"] == {"营收":"wide","经营现金流":"reading"}
    chain, _ = apply_figure_layout(parts, moved, figure_layout_intent("把营收图移到净利润图后面"))
    assert chain["after"] == [{"figure":"营收","anchor":"净利润"},{"figure":"经营现金流","anchor":"营收"}]
    headings=figure_headings("## 一、经营分析\n正文\n```md\n## 不可引用\n```")
    assert headings == ["一、经营分析"]
    section, _ = apply_figure_layout(parts, {}, figure_layout_intent("把经营现金流图移到经营分析下面"), headings=headings)
    assert section["after"] == [{"figure":"经营现金流","anchor":"一、经营分析"}]
    assert apply_figure_layout(parts, exact, figure_layout_intent("恢复图表布局"))[0] == {}
    assert figure_layout_intent("把现金流图放宽，然后重新计算同比") is None
    assert figure_layout_intent("把网页放大一点") is None
    assert figure_layout_intent("放大这张图一点") == ("width", "这张图", "wide")
    assert [part["layout"]["series"][0]["values"] for part in parts] == [[6,8],[2,3],[1,4]]


def test_figure_layout_rpc_only_changes_saved_layout(tmp_path, vault):
    from yunyi_core.service import Service

    app = Service(tmp_path/"layout", lambda *_: None, vault)
    try:
        charts = [card("营收",[6,8]),card("经营现金流",[2,3])]
        body = '经营情况。\n\n<!-- yunyi-figures: ["营收"] -->\n\n<!-- yunyi-figures: ["经营现金流"] -->'
        with app.store.connect() as db:
            q = message(db,"用户","分析经营情况")
            a = message(db,"云仪",body,reply_to=q,detail={"components":charts,"sources":[q]})
        out = app.chat.figure_layout(a,"把经营现金流移到营收下面")
        assert out["handled"]
        latest = app.timeline()["messages"][-1]
        assert latest["id"] == a and latest["body"] == body and latest["detail"]["components"] == charts
        assert latest["detail"]["sources"] == [q]
        assert latest["detail"]["figure_layout_edits"] == {"after":[{"figure":"经营现金流","anchor":"营收"}]}
        with app.store.connect() as db:
            assert not db.execute("SELECT 1 FROM agent_run").fetchone()
            row = db.execute("SELECT detail FROM message WHERE id=?", (a,)).fetchone()
            assert json.loads(row[0])["figure_layout_edits"]
    finally:
        app.close()


def test_canvas_focus_targets_only_a_checked_member_and_keeps_data(tmp_path, vault):
    from yunyi_core.service import Service

    app = Service(tmp_path / "canvas", lambda *_: None, vault)
    charts = [card("营收", [6, 8]), card("净利润", [2, 3]), card("现金流", [1, 4]), card("订单", [8, 9])]
    marker = '<!-- yunyi-figures: {"figures":["营收","净利润","现金流"],"relation":"canvas"} -->'
    body = f"结论。\n\n{marker}\n\n详细结论。"
    try:
        with app.store.connect() as db:
            question = message(db, "用户", "分析公司")
            fenced = message(db, "云仪", f"```md\n{marker}\n```", reply_to=question, detail={"components": charts})
            second = message(db, "用户", "打开这份分析")
            answer = message(db, "云仪", body, reply_to=second, detail={"components": charts})
        assert app.chat.figure_layout(fenced, "聚焦净利润") == {"handled": False}
        assert app.chat.figure_layout(answer, "重点看订单") == {"handled": False}
        assert app.chat.figure_layout(answer, "重点看净利润")["handled"]
        row = next(row for row in app.timeline()["messages"] if row["id"] == answer)
        assert row["body"] == body
        assert row["detail"]["figure_layout_edits"] == {"focus": "净利润"}
        assert row["detail"]["components"] == charts
        assert app.chat.figure_layout(answer, "恢复图表布局")["handled"]
        with app.store.connect() as db:
            assert not db.execute("SELECT 1 FROM agent_run").fetchone()
    finally:
        app.close()

def test_current_native_figure_can_widen_inline_without_replacing_parts():
    parts = [card("营收", [6, 8]), {"title": "复盘流程", "layout": {"type": "diagram"}}]
    operation = figure_layout_intent("请帮我把这张图解展开。")
    assert operation == ("width", "这张图", "wide")
    inline, _ = apply_figure_layout(parts, {}, operation, block=1)
    assert inline == {"widths":{"复盘流程":"wide"}}
    assert apply_figure_layout(parts, {}, figure_layout_intent("把图放大"), block=1)[0] == inline
    next_edit, _ = apply_figure_layout(parts, inline, figure_layout_intent("把营收放大"))
    assert next_edit == {"widths":{"复盘流程":"wide","营收":"wide"}}
    assert parts[0]["layout"]["series"][0]["values"] == [6, 8]
    assert figure_layout_intent("展开「复盘流程」") is None
