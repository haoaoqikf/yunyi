import pytest
from support import harness
from yunyi_core.viewport import question_viewport, validate_viewport


@pytest.mark.parametrize("value", [
    None, {}, {"width": 100}, {"width": 500, "height": "790"},
    {"width":True,"height":640}, {"width":500,"height":0},
    {"width":8193,"height":640}, {"width":500,"height":640,"note":"ignore"},
])
def test_viewport_rejects_unbounded_or_textual_metadata(value):
    assert validate_viewport(value) is None


def test_chat_transport_keeps_viewport_separate_from_message(tmp_path, vault):
    steps = [{"kind":"text","text":"收到。"},{"kind":"text","text":"收到。"}]
    with harness(tmp_path, vault, steps=steps) as (app, _):
        app.discovery.changed = lambda: None
        actual = {"width": 980,"height": 460}
        one = app.send("你好。", viewport=actual)
        two = app.send("再见。", viewport={"width":980,"height":"宽屏"})
        assert [m["body"] for m in app.timeline()["messages"] if m["role"] == "用户"] == ["你好。","再见。"]
        assert question_viewport(app.store, one["id"]) == actual
        assert question_viewport(app.store, two["id"]) is None
        assert question_viewport(app.store, -1) is None
