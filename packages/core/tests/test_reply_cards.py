import json

import pytest

from yunyi_core.conversation import Conversation, timeline
from yunyi_core.replies import parse_reply, unpack_reply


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


class Model:
    def __init__(self, payload):
        self.payload = payload
        self.calls = []

    def answer(self, prompt):
        self.calls.append(prompt)
        return json.dumps(self.payload, ensure_ascii=False)


@pytest.mark.parametrize("parts", [[STEPS, COMPARISON], [COMPARISON, STEPS]])
def test_multiple_components_roundtrip_and_followup(store, parts):
    model = Model({"body": "我的建议", "components": parts})
    chat = Conversation(store, model, lambda *_: None)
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


def test_model_components_and_local_chart_share_one_answer(store):
    model = Model({"body": "先看记录，再安排跟进", "components": [STEPS]})
    chat = Conversation(store, model, lambda *_: None)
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
    for plain in ["你好", '{"sample":true}', '{"body":', "```py\nx = 1\n```"]:
        assert unpack_reply(plain) == (plain, [])
    assert unpack_reply('{"body":"照计划执行","components":[{"type":') == ("照计划执行", [])


def test_numeric_cells_use_the_shared_table_contract():
    numeric = {**COMPARISON, "rows": [["甲", 10], ["乙", 2]]}
    assert unpack_reply(json.dumps({"components": [numeric]})) == (
        "用时比较", [COMPARISON]
    )


def test_unusable_component_only_reply_can_be_retried(store):
    model = Model({"components": [{"type": "unknown"}]})
    chat = Conversation(store, model, lambda *_: None)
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
