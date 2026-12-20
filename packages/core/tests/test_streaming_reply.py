import json

import pytest
from yunyi_core.errors import UserError
from yunyi_core.replies import parse_reply, _SIMPLE
from yunyi_core.streaming_reply import ReplyPreview


def wire(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def test_text_and_json_string_are_visible_before_completion():
    plain = ReplyPreview()
    for expected in ["学", "学物", "学物理"]:
        plain.feed(expected[-1])
        assert plain.snapshot() == (expected, [])

    reply = ReplyPreview()
    reply.feed('{"body":"你')
    assert reply.snapshot() == ("你", [])
    for chunk in (r"\uD8", "3D", r"\uDE"):
        reply.feed(chunk)
        assert reply.snapshot() == ("你", [])
    reply.feed(r"00\n\u754C\"")
    assert reply.snapshot() == ('你😀\n界"', [])
    reply.feed('","memory_sources":[123]}')
    assert reply.snapshot() == ('你😀\n界"', [])


def test_code_fences_disclaimer_and_internal_metadata():
    part = _SIMPLE
    document = {"memory_sources": [123], "body": "先预测", "components": [part]}
    reply = ReplyPreview()
    raw = "先预测\n\n```JSON\n" + wire(document) + "\n```\n再核对。"
    for c in raw:
        reply.feed(c)
        body, _ = reply.snapshot()
        assert not any(
            word in body for word in ("{", "memory_sources", "components", "123", "`")
        )
    assert reply.snapshot() == parse_reply(raw)[:2]

    source = "```python\n" + wire(document) + "\n```\n"
    ordinary = ReplyPreview()
    ordinary.feed(source)
    assert ordinary.snapshot() == (source, [])
    literal = ReplyPreview("请给我一个 JSON 示例")
    for i, ch in enumerate(raw):
        literal.feed(ch)
        assert literal.snapshot() == (raw[: i + 1], [])


def test_panel_appears_only_after_it_closes():
    panel = {
        "type": "panel",
        "title": "估算",
        "state": [],
        "computed": [],
        "layout": {"type": "text", "text": "内容"},
    }
    raw = wire({"body": "结论", "components": [panel]})
    stream = ReplyPreview()
    cut = raw.index('"layout"')
    for ch in raw[:cut]:
        stream.feed(ch)
        body, parts = stream.snapshot()
        assert all(part["type"] != "panel" for part in parts)
    for ch in raw[cut:]:
        stream.feed(ch)
    body, parts = stream.snapshot()
    assert body == "结论"
    assert [part["type"] for part in parts] == ["panel"]


@pytest.mark.parametrize(
    "fragment",
    [
        '{"bo',
        '{"body"',
        '{"body":',
        '{"body":"结论未完',
        '{"components":[{"type":',
        '```json\n{"memory_sources":[1',
    ],
)
def test_truncated_wire_never_becomes_a_successful_raw_message(fragment):
    with pytest.raises(UserError, match="格式不完整"):
        parse_reply(fragment)
    assert parse_reply(fragment, "请原样输出 JSON 示例") == (fragment, [], [])
    assert parse_reply("可读的说明。\n" + fragment) == ("可读的说明。", [], [])
    assert parse_reply('{"body":"完整正文"}') == ("完整正文", [], [])


def test_fences_arrays_and_inline_markdown_remain_readable():
    card = _SIMPLE
    raw = wire({"components": [card]})
    framed = "`" * 4 + "json\n" + raw + "\n" + "`" * 5 + "\n然后记录。"
    for sample in (
        framed,
        "[\n" + raw + "\n]",
        "{变量} 表示位置。",
        "```python\n" + raw + "\n```",
    ):
        stream = ReplyPreview()
        for char in sample:
            stream.feed(char)
        assert stream.snapshot() == parse_reply(sample)[:2]
    inline = ReplyPreview()
    inline.feed("`F")
    assert inline.snapshot() == ("`F", [])


def test_malformed_inline_component_preserves_following_prose_and_components():
    heading = "## 七、年度目标"
    broken_table = wire({"component": {
        "type": "panel", "title": "年度目标",
        "layout": {"type": "table", "columns": ["指标"], "rows": [["增长率"]]},
    }})[:-1]
    explanation = "上半年的数据与年度目标仍有差距。"
    conclusion = "## 八、结论\n\n数据见统计公报。"
    raw = "\n\n".join((
        heading, broken_table, explanation, wire({"component": _SIMPLE}), conclusion,
    ))
    issues = []

    body, parts, _ = parse_reply(raw, issues=issues)

    before_chart = "\n\n".join((heading, "所需的图形或控件未完整生成。", explanation))
    assert body == before_chart + "\n\n" + conclusion
    assert [(part["title"], part["after"]) for part in parts] == [(_SIMPLE["title"], len(before_chart))]
    assert issues == ["面板 JSON 不完整"]


def test_repeated_model_envelopes_project_each_text_block_without_exposing_metadata():
    step = _SIMPLE
    first = wire({"body": "甲", "components": [step] * 3, "memory_sources": [1]})
    second = (
        "```JSON\n"
        + wire({"body": "乙", "components": [step] * 3, "memory_sources": [1, 2]})
        + "\n```"
    )
    raw = first + "\n\n中间说明。\n" + second + "\n结束。"
    reading = ReplyPreview()
    seen_second = False
    for char in raw:
        reading.feed(char)
        body, parts = reading.snapshot()
        assert not any(s in body for s in ("{", "`", "components", "memory_sources"))
        assert len(parts) <= 6
        seen_second |= body.endswith("乙")
    assert seen_second
    assert reading.snapshot()[0] == "甲\n\n中间说明。\n\n乙\n\n结束。"
    assert [p["after"] for p in reading.snapshot()[1]] == [1, 1, 1, 11, 11, 11]
    assert parse_reply(raw) == (*reading.snapshot(), [1, 2])
    assert parse_reply(first + '\n{"body":"截断') == parse_reply(first)


def test_ill_formed_escaped_surrogates_can_still_be_read_and_persisted():
    part = {
        "type": "panel", "title": "标题",
        "layout": {"type": "disclosure", "items": [{"label": "题", "detail": "记录"}]},
    }
    raw = (
        wire({"body": "首末", "components": [part]})
        .replace("末", r"\ud800末\ud800")
        .replace("记录", r"\udc00记录")
    )
    stream = ReplyPreview()
    for char in raw:
        stream.feed(char)
        stream.snapshot()[0].encode("utf-8")
    body, parts, _ = parse_reply(raw)
    assert stream.snapshot() == (body, parts)
    assert body == "首�末�" and parts[0]["layout"]["items"][0]["detail"] == "�记录"
    json.dumps(parts, ensure_ascii=False).encode("utf-8")
    assert parse_reply(raw, "请返回 JSON") == (raw, [], [])


def test_composable_interactive_panel_streams_complete_nested_atoms_without_guesses():
    chart = {"type": "chart", "kind": "line", "title": "两条趋势",
             "x": {"label": "年份", "unit": "年"}, "y": {"label": "金额", "unit": "元"},
             "series": [{"label": "甲", "values": {"each": "year", "from": 1,
                         "to": {"expr": "years"}, "step": 1, "expr": "100 * 1.08 ^ year"}},
                        {"label": "乙", "values": {"each": "year", "from": 1,
                         "to": {"expr": "years"}, "step": 1, "expr": "100 * 1.1 ^ year"}}]}
    metric = {"type": "metric", "label": "期末差额", "value": {"expr": "100 * (1.1 ^ years - 1.08 ^ years)"}}
    slider = {"type": "slider", "bind": "years"}
    panel = {"type": "panel", "title": "趋势比较",
             "state": [{"name": "years", "kind": "number", "default": 50, "min": 1, "max": 50,
                        "step": 1, "label": "期限", "unit": "年"}],
             "computed": [], "layout": {"type": "vstack", "children": [
                 {"type": "row", "share": 8, "children": [
                     chart, {"type": "group", "title": "参数与结果", "surface": "light",
                             "children": [slider, metric]},
                 ]},
             ]}}
    raw = wire({"body": "差距会随年限扩大。", "component": panel, "tail": "按固定年化估算。"})
    first, next_, end = raw.index(wire(slider)), raw.index(wire(metric)), raw.index('"tail"')
    stream = ReplyPreview()
    phases = [
        (0, first + len(wire(slider)) - 1, ["chart"], []),
        (first + len(wire(slider)) - 1, next_, ["chart", "group"], ["slider"]),
        (next_, end, ["chart", "group"], ["slider", "metric"]),
        (end, len(raw), ["chart", "group"], ["slider", "metric"]),
    ]
    for start, stop, row_types, group_types in phases:
        stream.feed(raw[start:stop])
        body, parts = stream.snapshot()
        assert body.startswith("差距会随年限扩大。")
        row = parts[0]["layout"]["children"][0]
        assert row["share"] == 8
        assert [child["type"] for child in row["children"]] == row_types
        assert row["children"][0]["series"][0]["values"]["to"]["ast"]
        if group_types:
            assert row["children"][1]["surface"] == "light"
            assert [child["type"] for child in row["children"][1]["children"]] == group_types
    assert parse_reply(raw) == (*stream.snapshot(), [])
