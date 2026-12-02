import json

import pytest
from yunyi_core.errors import UserError
from yunyi_core.replies import parse_reply
from yunyi_core.streaming_reply import ReplyPreview


def wire(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def test_complete_motion_can_be_used_while_the_next_card_is_pending():
    scene = {"type": "linear_motion", "title": "小车", "initial_velocity": 0, "acceleration": 2, "duration": 4}
    stream = ReplyPreview()
    stream.feed('{"body":"观察运动","components":[' + wire(scene)[:-2])
    assert stream.snapshot() == ("观察运动", [])
    stream.feed('4},{"type":"steps"')
    assert stream.snapshot() == ("观察运动", [scene])


@pytest.mark.parametrize("atom", ["NaN", "Infinity", "-Infinity", "1e999", "-1e999"])
@pytest.mark.parametrize("field", ["initial_velocity", "acceleration", "duration"])
@pytest.mark.parametrize("body_first", [True, False])
def test_nonfinite_motion_atoms_do_not_swallow_siblings_or_later_body(atom, field, body_first):
    scene = {
        "type": "linear_motion", "title": "无效实验",
        "initial_velocity": 0, "acceleration": 2, "duration": 4,
        field: "INVALID_NUMBER",
    }
    first = {"type": "steps", "title": "先观察", "items": [{"label": "观察", "detail": "确认起点"}]}
    last = {"type": "steps", "title": "再核对", "items": [{"label": "核对", "detail": "保留这一步"}]}
    parts = [first, scene, last]
    document = {"body": "可读结论", "components": parts} if body_first else {
        "components": parts, "body": "可读结论",
    }
    raw = wire(document).replace('"INVALID_NUMBER"', atom)
    stream = ReplyPreview()
    for char in raw:
        stream.feed(char)
        body, cards = stream.snapshot()
        assert all(card["type"] == "steps" for card in cards)
        assert atom not in body
    assert stream.snapshot() == parse_reply(raw)[:2] == ("可读结论", [first, last])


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


@pytest.mark.parametrize(
    "card,field,entries,min_count",
    [
        (
            {"type": "comparison", "title": "对比", "columns": ["位置", "速度"]},
            "rows",
            [["右端", 0], ["平衡处", 0.4], ["左端", 0]],
            2,
        ),
        (
            {"type": "steps", "title": "步骤"},
            "items",
            [{"label": x, "detail": "由公式检验"} for x in ["先预测", "计算", "核查"]],
            1,
        ),
        (
            {
                "type": "curve",
                "title": "实验",
                "x_label": "时间",
                "x_unit": "s",
                "y_label": "电压",
                "y_unit": "V",
            },
            "points",
            [[0, 0], [0.5, 1.235], [2, 3.16]],
            2,
        ),
    ],
)
def test_items_arrive_only_after_the_entire_entry_is_valid(
    card, field, entries, min_count
):
    prefix = '{"body":"课堂","components":[' + wire(card)[:-1] + ',"' + field + '":['
    stream = ReplyPreview()
    stream.feed(prefix)
    prior = stream.snapshot()
    assert prior == ("课堂", [])
    for i, entry in enumerate(entries):
        data = wire(entry)
        stream.feed(("," if i else "") + data[:-1])
        assert stream.snapshot() == prior
        stream.feed(data[-1])
        expected = {**card, field: entries[: i + 1]}
        clean = parse_reply(wire({"body": "课堂", "components": [expected]}))[1]
        assert len(clean) == int(i + 1 >= min_count)
        # 前一帧仍拥有自己的条目数组，可安全异步交给桌面。
        if prior[1]:
            assert len(prior[1][0][field]) == i
        prior = stream.snapshot()
        assert prior == ("课堂", clean)
    stream.feed(']}],"memory_sources":[23]}')
    assert stream.snapshot() == prior


def test_bar_appears_only_when_categories_and_values_are_both_complete():
    card = {
        "type": "bar", "title": "各方案成本",
        "x_label": "方案", "x_unit": "", "y_label": "成本", "y_unit": "元",
        "categories": ["方案一", "方案二"], "values": [120, 90],
    }
    raw = wire({"body": "对比", "components": [card]})
    stream = ReplyPreview()
    shown = []
    for char in raw:
        stream.feed(char)
        body, cards = stream.snapshot()
        assert "对比".startswith(body)
        assert cards in ([], [card])
        shown.append(bool(cards))
    assert stream.snapshot() == ("对比", [card])
    assert any(shown)


def test_mismatched_bar_never_shows_and_keeps_later_card():
    bad = {
        "type": "bar", "title": "各方案成本",
        "x_label": "方案", "x_unit": "", "y_label": "成本", "y_unit": "元",
        "categories": ["方案一", "方案二"], "values": [120],
    }
    good = {"type": "steps", "title": "核对", "items": [{"label": "回读", "detail": "核对数字"}]}
    raw = wire({"body": "对比", "components": [bad, good]})
    stream = ReplyPreview()
    for char in raw:
        stream.feed(char)
        assert all(card["type"] == "steps" for card in stream.snapshot()[1])
    assert stream.snapshot() == parse_reply(raw)[:2] == ("对比", [good])


def test_code_fences_disclaimer_and_internal_metadata():
    part = {
        "type": "steps",
        "title": "观察",
        "items": [{"label": "放手", "detail": "记录位置"}],
    }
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


def test_invalid_entry_and_unknown_card_do_not_hide_valid_sibling():
    invalid = {
        "type": "curve",
        "title": "曲线",
        "x_label": "t",
        "y_label": "x",
        "x_unit": "s",
        "y_unit": "m",
        "points": [[0, 0], [1, 0.5], [0, 99]],
    }
    valid = {
        "items": [{"label": "回读", "detail": "核对表格"}],
        "title": "检验",
        "type": "steps",
    }
    raw = wire(
        {
            "components": [{"type": "unknown", "html": "UNSAFE"}, invalid, valid],
            "body": "按顺序检查",
        }
    )
    stream = ReplyPreview()
    for ch in raw:
        stream.feed(ch)
        body, parts = stream.snapshot()
        assert "UNSAFE" not in body and all(
            p.get("type") in ("curve", "steps") for p in parts
        )
    assert stream.snapshot() == ("按顺序检查", [valid])


def test_legacy_object_and_long_cards_are_validated_at_entry_boundaries(monkeypatch):
    import yunyi_core.replies as module

    original, calls = module.normalized_component, []

    def checked(part):
        if isinstance(part, dict) and "type" in part:
            calls.append(part["type"])
        return original(part)

    monkeypatch.setattr(module, "normalized_component", checked)
    card = {
        "type": "steps",
        "title": "例题",
        "items": [{"label": "振动", "detail": "力学" * 400} for _ in range(12)],
    }
    raw = wire({"component": card, "body": "结论"})
    stream = ReplyPreview()
    for ch in raw:
        stream.feed(ch)
        stream.snapshot()
    assert stream.snapshot() == ("结论", [card])
    assert len(calls) < 24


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
    card = {
        "type": "steps",
        "title": "练习",
        "items": [{"label": "核对", "detail": "核对符号"}],
    }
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


def test_oversized_partial_table_has_bounded_validation_cost(monkeypatch):
    import yunyi_core.replies as module

    original = module.normalized_component
    lengths = []

    def inspected(part):
        if isinstance(part, dict) and isinstance(part.get("rows"), list):
            lengths.append(len(part["rows"]))
        return original(part)

    monkeypatch.setattr(module, "normalized_component", inspected)
    stream = ReplyPreview()
    stream.feed(
        '{"body":"超限","components":[{"type":"comparison","title":"表","columns":["甲","乙"],"rows":['
    )
    for index in range(250):
        stream.feed(("," if index else "") + '["1","2"]')
        stream.snapshot()
    assert max(lengths) == 20
    stream.feed("]}]}")
    assert stream.snapshot() == ("超限", [])


def test_repeated_model_envelopes_project_each_text_block_without_exposing_metadata():
    step = {
        "type": "steps",
        "title": "步骤",
        "items": [{"label": "观察", "detail": "记录位置"}],
    }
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
        assert len(parts) <= 4
        seen_second |= body.endswith("乙")
    assert seen_second
    assert reading.snapshot() == ("甲\n\n中间说明。\n\n乙\n\n结束。", [step] * 4)
    assert parse_reply(raw) == (*reading.snapshot(), [1, 2])
    assert parse_reply(first + '\n{"body":"截断') == ("甲", [step] * 3, [1])


def test_ill_formed_escaped_surrogates_can_still_be_read_and_persisted():
    part = {
        "type": "steps",
        "title": "标题",
        "items": [{"label": "题", "detail": "记录"}],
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
    assert body == "首�末�" and parts[0]["items"][0]["detail"] == "�记录"
    json.dumps(parts, ensure_ascii=False).encode("utf-8")
    assert parse_reply(raw, "请返回 JSON") == (raw, [], [])
