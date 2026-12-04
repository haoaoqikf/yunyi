"""回复通过真实持久层时的内容顺序、损坏节点和历史读取。"""

import json

from yunyi_core.conversation import Conversation, timeline
from yunyi_core.replies import _FLOW, _SIMPLE
from yunyi_core.storage import message
from support import StubRuntime


def test_mixed_answer_roundtrip_and_followup(store):
    text = (
        "先看成本。😀\n\n" + json.dumps({"component": _SIMPLE}, ensure_ascii=False)
        + "\n再看保存规则。\n"
        + json.dumps({"component": _FLOW}, ensure_ascii=False)
        + "\n最后说明口径。"
    )
    calls = []

    def model(prompt, on_text):
        calls.append(prompt)
        return text

    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    chat.send("比较两种方案")
    with store.connect() as db:
        reply = timeline(db)["messages"][-1]
        body = reply["body"]
        first, second = reply["detail"]["components"]
        assert body == "先看成本。😀\n\n再看保存规则。\n\n最后说明口径。"
        assert body[:first["after"]] == "先看成本。😀"
        assert body[first["after"]:second["after"]].strip() == "再看保存规则。"
    chat.send("刚才方案一原始成本是多少？")
    assert "120" in calls[-1] and "成本 (元)" in calls[-1]


def test_old_saved_components_are_projected_without_rewriting_history(store):
    records = [
        {"type": "steps", "title": "步骤", "items": [{"label": "核对", "detail": "检查目录。"}]},
        {"type": "comparison", "title": "比较", "columns": ["方案", "分钟"],
         "rows": [["甲", "10"], ["乙", "2"]]},
        {"type": "curve", "title": "电容实测", "x_label": "时间", "x_unit": "ms",
         "y_label": "电压", "y_unit": "V", "points": [[0, 0], [0.5, 1.235]]},
        {"type": "bar", "title": "成本", "x_label": "方案", "x_unit": "",
         "y_label": "成本", "y_unit": "元", "categories": ["甲", "乙"], "values": [10, 2]},
        {"type": "linear_motion", "title": "早已退役"},
    ]
    with store.connect() as db:
        mid = message(db, "云仪", "历史说明", None, detail={"components": records})
        reply = timeline(db)["messages"][-1]
        saved = json.loads(db.execute("SELECT detail FROM message WHERE id=?", (mid,)).fetchone()[0])
    assert saved["components"] == records
    kept = reply["detail"]["components"]
    assert [p["layout"]["type"] for p in kept] == ["disclosure", "table", "chart", "chart"]
    assert kept[2]["layout"]["series"][0]["points"][-1] == [0.5, 1.235]
    assert kept[3]["layout"]["y"]["unit"] == "元"
