import json

import pytest

from yunyi_core.conversation import Conversation, timeline
from yunyi_core.replies import unpack_reply


STEPS = {"type": "steps", "title": "阅读计划", "items": [{"label": "选书", "detail": "先读目录"}]}
COMPARISON = {"type": "comparison", "title": "比较", "columns": ["名称", "时间"], "rows": [["甲", "10"], ["乙", "2"]]}


@pytest.mark.parametrize("component", [STEPS, COMPARISON])
def test_component_roundtrip_and_followup(store, component):
    class Model:
        calls = []

        def answer(self, prompt):
            self.calls.append(prompt)
            return json.dumps({"body": "我的建议", "component": component}, ensure_ascii=False)

    model = Model()
    chat = Conversation(store, model, lambda *_: None)
    chat.send("阅读安排")
    with store.connect() as db:
        answer = timeline(db)["messages"][-1]
        assert answer["body"] == "我的建议"
        assert answer["detail"]["component"] == component
    chat.send("第二个选项怎么样")
    assert component["title"] in json.loads(model.calls[-1].split("\n", 1)[1])["引用原文"][-1]["body"]


@pytest.mark.parametrize("bad", [
    {"type": "web", "html": "<iframe/>"},
    {**STEPS, "items": []},
    {**COMPARISON, "rows": [["短行"], ["正常", "行"]]},
    {**COMPARISON, "rows": [["1", "2", "3"], ["4", "5"]]},
])
def test_invalid_component_keeps_conclusion(bad):
    assert unpack_reply(json.dumps({"body": "结论", "component": bad})) == ("结论", None)


def test_plain_code_and_fenced_envelope():
    for plain in ["你好", '{"sample":true}', '{"body":']:
        assert unpack_reply(plain) == (plain, None)
    raw = json.dumps({"body": "计划", "component": STEPS})
    assert unpack_reply("```json\n" + raw + "\n```") == ("计划", STEPS)
