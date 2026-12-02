import json

import pytest

from yunyi_core.conversation import Conversation, _card_outline, timeline
from yunyi_core.errors import UserError
from yunyi_core.replies import parse_reply, unpack_reply
from yunyi_core.storage import Store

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


MOTION = {
    "type": "linear_motion", "title": "反向运动", "initial_velocity": -3,
    "acceleration": 2, "duration": 4,
}


@pytest.mark.parametrize("parts", [
    [STEPS, COMPARISON], [COMPARISON, CURVE, STEPS], [MOTION, STEPS], [BAR, STEPS],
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
        if part["type"] == "linear_motion":
            assert "初速度 -3 m/s，加速度 2 m/s²，时长 4 s" in source["body"]
        if part["type"] == "bar":
            # 无量纲的轴不写括号，分类与数值成对进入追问摘录。
            assert "方案｜成本 (元)" in source["body"]
            assert "方案一｜120" in source["body"]


def test_motion_parameters_survive_store_restart_and_distant_followup(store):
    model = Model({"body": "你好"})
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    chat.send("你好")
    scene = {**MOTION, "title": "星澜小车"}
    model.payload = {"body": "拖动时间观察。", "components": [scene]}
    chat.send("给星澜小车做个实验")
    with store.connect() as db:
        original = timeline(db)["messages"][-1]
    model.payload = {"body": "收到"}
    for index in range(6):
        chat.send(f"换个话题，记录第 {index} 次例会")

    reopened_store = Store(store.path.parent)
    reopened = Conversation(reopened_store, model, lambda *_: None, StubRuntime(model))
    with reopened_store.connect() as db:
        saved = next(row for row in timeline(db)["messages"] if row["id"] == original["id"])
        assert saved["detail"]["components"] == [scene]
    reopened.send("回到星澜小车，原题初速度、加速度和时长是多少？")
    sources = json.loads(model.calls[-1].split("\n", 1)[1])["引用原文"]
    source = next(row for row in sources if row["id"] == original["id"])
    assert "星澜小车｜初速度 -3 m/s，加速度 2 m/s²，时长 4 s" in source["body"]


@pytest.mark.parametrize("field,lower,upper", [
    ("initial_velocity", -1000, 1000),
    ("acceleration", -1000, 1000),
    ("duration", 0.01, 3600),
])
def test_motion_parameter_bounds_preserve_body_and_valid_sibling(field, lower, upper):
    for value in (lower, upper):
        scene = {**MOTION, field: value}
        raw = json.dumps({"body": "原题", "components": [scene, STEPS]})
        assert unpack_reply(raw) == ("原题", [scene, STEPS]), (field, value)
    for value in (lower - 0.001, upper + 0.001, True, None, "2", float("nan"), float("inf"), -float("inf")):
        raw = json.dumps({"body": "原题", "components": [{**MOTION, field: value}, STEPS]})
        assert unpack_reply(raw) == ("原题", [STEPS]), (field, value)


@pytest.mark.parametrize("value", [float("nan"), float("inf"), -float("inf")])
def test_interrupted_invalid_motion_keeps_later_card_and_body(store, value):
    raw = json.dumps({
        "components": [{**MOTION, "acceleration": value}, STEPS],
        "body": "保留已收到的结论",
    }, ensure_ascii=False)

    class InterruptedModel:
        def __call__(self, prompt, on_text):
            # 顶层还没有关闭时断流，只有预览可以恢复随后到达的正文和有效步骤。
            for char in raw[:-1]:
                on_text(char)
            raise UserError("模拟连接中断")

    chat = Conversation(store, InterruptedModel(), lambda *_: None, StubRuntime(InterruptedModel()))
    question = chat.send("演示小车运动")
    with store.connect() as db:
        saved, = timeline(db)["messages"]
    assert saved["id"] == question["id"] and saved["status"] == "失败"
    assert saved["detail"]["partial"] == {
        "body": "保留已收到的结论", "components": [STEPS],
    }


def test_model_components_and_local_chart_share_one_answer(store):
    model = Model({"body": "先看记录，再安排跟进", "components": [STEPS]})
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    chat.send("最近七天每天新增多少个待处理 PR？还要给我跟进安排。")
    with store.connect() as db:
        detail = timeline(db)["messages"][-1]["detail"]
    assert detail["components"] == [STEPS]
    assert detail["chart"]["type"] == "bar"
    assert len(detail["chart"]["days"]) == 7


@pytest.mark.parametrize(
    "bad",
    [
        {"type": "web", "html": "<iframe/>"},
        {**MOTION, "duration": 0},
        {**MOTION, "acceleration": float("nan")},
        {**MOTION, "initial_velocity": float("inf")},
        {**MOTION, "duration": "4 s"},
        {**MOTION, "acceleration": -1001},
        {**MOTION, "title": ""},
        {**MOTION, "title": " \t\n"},
        {**MOTION, "title": "题" * 121},
        {**MOTION, "formula": "run_arbitrary_code()"},
        {key: value for key, value in MOTION.items() if key != "duration"},
        {**STEPS, "items": []},
        {**COMPARISON, "rows": [["短行"], ["正常", "行"]]},
        {**COMPARISON, "rows": [["1", "2", "3"], ["4", "5"]]},
    ],
)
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
