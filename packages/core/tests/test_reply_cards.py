import json

import pytest

from yunyi_core.conversation import Conversation, _card_outline, timeline
from yunyi_core.replies import parse_reply, unpack_reply

from support import StubRuntime


STEPS = {
    "type": "steps",
    "title": "阅读计划",
    "items": [{"label": "选书", "detail": "先读目录"}],
}
COMPARISON = {
    "type": "comparison",
    "title": "用时比较",
    "columns": ["名称", "时间"],
    "rows": [["甲", "10"], ["乙", "2"]],
}
CURVE = {
    "type": "curve", "title": "电容充电实测",
    "x_label": "时间", "x_unit": "ms", "y_label": "电压", "y_unit": "V",
    "points": [[0, 0], [0.5, 1.235], [2, 3.16]],
}
BAR = {
    "type": "bar", "title": "各方案成本",
    "x_label": "方案", "x_unit": "", "y_label": "成本", "y_unit": "元",
    "categories": ["方案一", "方案二"], "values": [120, 90],
}


class Model:
    def __init__(self, payload):
        self.payload = payload
        self.calls = []

    def answer(self, prompt):
        self.calls.append(prompt)
        return json.dumps(self.payload, ensure_ascii=False)


@pytest.mark.parametrize("parts", [
    [STEPS, COMPARISON], [COMPARISON, CURVE, STEPS], [BAR, STEPS],
])
def test_multiple_components_roundtrip_and_followup(store, parts):
    model = Model({"body": "我的建议", "components": parts})
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    chat.send("阅读安排")
    with store.connect() as db:
        answer = timeline(db)["messages"][-1]
        assert answer["body"] == "我的建议"
        assert answer["detail"]["components"] == parts
    chat.send("第二个选项怎么样")
    sources = json.loads(model.calls[-1].split("\n", 1)[1])["引用原文"]
    source = next(item for item in sources if item["id"] == answer["id"])
    for part in parts:
        assert part["title"] in json.dumps(source, ensure_ascii=False)
        if part["type"] == "curve":
            assert "时间 (ms)｜电压 (V)" in source["body"]
            assert "0.5｜1.235" in source["body"]
        if part["type"] == "bar":
            # 无量纲的轴不写括号，分类与数值成对进入追问摘录。
            assert "方案｜成本 (元)" in source["body"]
            assert "方案一｜120" in source["body"]


@pytest.mark.parametrize("bad", [
    {"type": "web", "html": "<iframe/>"},
    {"type": "linear_motion", "title": "旧实验", "initial_velocity": 0, "acceleration": 2, "duration": 4},
    {"type": "panel", "title": "错误节点", "state": [], "computed": [], "layout": {"type": "iframe", "src": "x"}},
    {**STEPS, "items": []},
    {**COMPARISON, "rows": [["短行"], ["正常", "行"]]},
    {**COMPARISON, "rows": [["1", "2", "3"], ["4", "5"]]},
])
def test_invalid_sibling_keeps_valid_components_and_body(bad):
    raw = json.dumps({"body": "结论", "components": [STEPS, bad, COMPARISON]})
    assert unpack_reply(raw) == ("结论", [STEPS, COMPARISON])
    assert unpack_reply(json.dumps({"body": "结论", "component": bad})) == ("结论", [])


def test_component_bounds_and_legacy_model_envelope():
    assert unpack_reply(json.dumps({"body": "结论", "components": [STEPS] * 5})) == (
        "结论", [STEPS] * 4
    )
    raw = json.dumps({"body": "计划", "component": STEPS})
    assert unpack_reply("```json\n" + raw + "\n```") == ("计划", [STEPS])


def test_plain_text_and_incomplete_component():
    for plain in ["你好", '{"sample":true}', "```py\nx = 1\n```"]:
        assert unpack_reply(plain) == (plain, [])
    assert unpack_reply('{"body":"照计划执行","components":[{"type":') == ("照计划执行", [])


def test_numeric_cells_use_the_shared_table_contract():
    numeric = {**COMPARISON, "rows": [["甲", 10], ["乙", 2]]}
    assert unpack_reply(json.dumps({"components": [numeric]})) == (
        "用时比较", [COMPARISON]
    )


@pytest.mark.parametrize("categories,values", [
    (["一"], [1]),
    ([], []),
    (["一", "二"], [1]),
    (["一", "  "], [1, 2]),
    (["一", "二"], [1, None]),
    (["一", "二"], [1, True]),
    (["一", "二"], [1, float("nan")]),
    (["一", "二"], [float("inf"), 1]),
    (["一", "二"], [1, 2**53 + 1]),
    ([str(i) for i in range(13)], [i for i in range(13)]),
])
def test_invalid_bar_keeps_text_and_other_cards(categories, values):
    raw = json.dumps({
        "body": "保留结论",
        "components": [{**BAR, "categories": categories, "values": values}, STEPS],
    })
    assert unpack_reply(raw) == ("保留结论", [STEPS])


def test_bar_values_stay_numbers():
    # 数值参与绘图，不能像表格单元格那样转成字符串。
    for values in (["120", "90"], [120, "90"], [120]):
        raw = json.dumps({"body": "结论", "components": [{**BAR, "values": values}]})
        assert unpack_reply(raw) == ("结论", [])
    fractional = {**BAR, "values": [120.5, -90.25]}
    assert unpack_reply(json.dumps({"components": [fractional]})) == (BAR["title"], [fractional])


def test_bar_excerpt_keeps_the_category_being_asked_about():
    categories = [f"方案{i}" for i in range(12)]
    values = [i * 10 for i in range(12)]
    bar = {**BAR, "categories": categories, "values": values}
    excerpt = _card_outline(bar, 80, ["方案7"])
    assert len(excerpt) <= 80
    assert "方案7｜70" in excerpt.splitlines()
    assert "方案0｜0" in excerpt.splitlines()
    assert "方案11｜110" in excerpt.splitlines()
    assert "节选" in excerpt


@pytest.mark.parametrize("points", [
    [], [[0, 1]], [[0, 1], [1, None]], [[0, 1], [1, True]],
    [[0, 1], [1, float("nan")]], [[0, 1], [float("inf"), 2]],
    [[0, 1], [1, 2**53 + 1]], [[0, 1], [0, 2]], [[1, 1], [-1, 2]],
    [[0, 1], [1, "2.0"]], [[0, 1], [1, 2, 3]], [[i, i] for i in range(61)],
])
def test_invalid_curve_keeps_text_and_other_cards(points):
    raw = json.dumps({"body": "保留结论", "components": [{**CURVE, "points": points}, STEPS]})
    assert unpack_reply(raw) == ("保留结论", [STEPS])


def test_dimensionless_curve_and_limits_keep_complete_numbers_for_followup():
    points = [[i, (i - 30) / 7] for i in range(60)]
    curve = {**CURVE, "y_unit": "", "points": points}
    assert unpack_reply(json.dumps({"components": [curve]})) == (curve["title"], [curve])
    excerpt = _card_outline(curve, 240, ["48"])
    assert len(excerpt) <= 240
    assert f"48｜{18 / 7}" in excerpt.splitlines()
    assert f"0｜{-30 / 7}" in excerpt.splitlines()
    assert f"59｜{29 / 7}" in excerpt.splitlines()
    assert "节选" in excerpt


def test_unusable_component_only_reply_can_be_retried(store):
    model = Model({"components": [{"type": "unknown"}]})
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    mid = chat.send("给点建议")["id"]
    with store.connect() as db:
        question = timeline(db)["messages"][-1]
        assert question["id"] == mid and question["status"] == "失败"
    model.payload = {"body": "收到", "components": []}
    chat.retry(mid)
    with store.connect() as db:
        messages = timeline(db)["messages"]
    assert len(messages) == 2 and messages[-1]["reply_to"] == mid


@pytest.mark.parametrize("fence", ["", "```json", "```JSON", "~~~json"])
def test_prose_and_protocol_block_share_one_parsed_answer(fence):
    body = "桂雨-9B463A"
    envelope = json.dumps({"body": body, "components": [STEPS], "memory_sources": [337]}, ensure_ascii=False)
    block = f"{fence}\n{envelope}\n{fence[:3]}" if fence else envelope
    assert parse_reply(body + "\n\n" + block) == (body, [STEPS], [337])
    assert parse_reply(block + "\n\n另附说明。") == (body + "\n\n另附说明。", [STEPS], [337])


def test_ordinary_json_and_code_documents_remain_readable():
    envelope = '{"body":"示例","components":[],"memory_sources":[337]}'
    examples = [
        '{"name":"普通文档","components":[]}',
        '{"sample":\n' + envelope + '\n}',
        "```python\n" + envelope + "\n```",
        "```json\n" + '{"description":"示例","components":[]}' + "\n```",
    ]
    for example in examples:
        assert parse_reply(example) == (example, [], [])
    example = "下面是示例。\n\n```json\n" + envelope + "\n```"
    assert parse_reply(example, "请给我一个 JSON 示例") == (example, [], [])
