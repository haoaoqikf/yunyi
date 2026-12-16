"""Use the real request/runtime/storage boundary with a controlled model."""

from support import harness


def test_plain_and_compound_answers_use_one_foreground_pipeline(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend([
            {"kind": "text", "text": "转换成本是换供应商要付出的代价。"},
            {"kind": "tool", "name": "present_companion", "args": {"index": 1, "placement": "compare"}},
            {"kind": "text", "text": "数据迁移和员工培训都增加转换成本。"},
        ])
        send = app.handlers["chat.send"]
        plain = send(text="什么是转换成本？")
        assert "workspace_companion" not in plain
        calls = [entry["body"] for entry in provider.requests if entry["body"].get("stream")]
        assert len(calls) == 1
        assert not any(tool["function"]["name"] == "present_companion" for tool in calls[0].get("tools", []))

        result = send(text="说明转换成本，旁边打开原网页 https://example.test/report 一起对照。")
        assert result["workspace_companion"] == {
            "target": {"kind": "web", "url": "https://example.test/report"}, "placement": "compare",
        }
        messages = app.handlers["timeline"]()["messages"]
        assert len([row for row in messages if row["id"] == result["id"]]) == 1
        reply = next(row for row in messages if row["reply_to"] == result["id"])
        assert "数据迁移和员工培训" in reply["body"]


def test_model_cannot_invent_companion_or_discard_primary_answer(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend([
            {"kind": "tool", "name": "present_companion", "args": {"index": 100, "placement": "stack"}},
            {"kind": "text", "text": "资料无法定位。转换成本仍可从迁移、培训和停工三方面理解。"},
        ])
        result = app.handlers["chat.send"](text="说明转换成本，旁边打开原网页 https://example.test/report。")
        assert "workspace_companion" not in result
        reply = app.handlers["timeline"]()["messages"][-1]
        assert "迁移、培训和停工" in reply["body"]
