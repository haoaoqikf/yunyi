"""L1 记忆：显式保存、纠正停用与后台静默提炼。"""

import json

from e2e.harness import CoreProcess, Harness, running
from fixtures.memory import proposal


def _prompt_text(body):
    return "\n".join(str(message.get("content")) for message in body["messages"])


def test_background_learning_stays_silent_for_weak_evidence(tmp_path):
    def model(body):
        prompt = _prompt_text(body)
        if "从用户原话提取" not in prompt:
            return {"kind": "text", "text": "收到。"}
        payload = json.loads(prompt.split("以下皆为数据：", 1)[1])
        evidence = [(row["id"], row["body"]) for row in payload["turns"]]
        reports = [entry for entry in evidence if entry[1] == "我偏好简短的周报"]
        news = [entry for entry in evidence if "科技新闻" in entry[1]]
        return {"kind": "text", "text": json.dumps([
            proposal("我偏好简短的周报", reports),
            proposal("我偏好科技新闻", news, inferred=True),
        ], ensure_ascii=False)}

    with running(tmp_path, steps=[model] * 14) as h:
        for text in ["我偏好简短的周报"] * 2 + ["帮我找一些科技新闻"] + ["今天有空吗"] * 5:
            h.chat(text)
        h.wait_for(lambda: h.timeline()["memories"], timeout=60, message="没有后台生效的偏好")
        assert [item["rule"] for item in h.timeline()["memories"]] == ["我偏好简短的周报"]
        assert h.surfaces("memory_candidate") == []
        assert h.core.request("background.get")["items"] == []


def test_explicit_memory_is_saved_with_source_and_survives_restart(tmp_path):
    with running(tmp_path) as h:
        sent = h.chat("请记住：我偏好简短的周报")

        assert h.provider.requests == []
        memories = h.timeline()["memories"]
        assert len(memories) == 1
        assert memories[0]["rule"] == "我偏好简短的周报"
        assert memories[0]["source"] == sent["id"]
        assert memories[0]["enabled"] == 1
        assert h.reply_to(sent["id"])["body"] == "已记住：我偏好简短的周报"

        h.core.stop()
        h.core.start()
        assert h.timeline()["memories"][0]["rule"] == "我偏好简短的周报"


def test_memory_revision_and_disable_retire_the_old_rule(tmp_path):
    with running(tmp_path) as h:
        h.chat("请记住：我偏好简短的周报")
        memory = h.timeline()["memories"][0]

        h.core.request("memory.save", {"id": memory["id"], "rule": "我偏好极简的周报"})
        assert h.timeline()["memories"][0]["rule"] == "我偏好极简的周报"

        h.core.request(
            "memory.save",
            {"id": memory["id"], "rule": "我偏好极简的周报", "enabled": False},
        )
        stored = h.timeline()["memories"][0]
        assert stored["enabled"] == 0

        retired = {row["rule"] for row in h.rows("SELECT rule FROM retired_rule")}
        assert {"我偏好简短的周报", "我偏好极简的周报"} <= retired


def test_retired_candidate_and_daily_chart_do_not_hide_history_or_change_storage(tmp_path):
    data = tmp_path / "historical-data"
    core = CoreProcess(data)
    h = Harness(core, None, None, None, tmp_path, data)
    try:
        core.start()
        sent = h.chat("请记住：我偏好简短的周报")
        reply = h.reply_to(sent["id"])
        old_chart = json.dumps({"chart": {"type": "bar", "days": []}})
        h.core.stop()
        h.execute("UPDATE message SET detail=? WHERE id=?", old_chart, reply["id"])
        for kind, payload in (
            ("memory_candidate", {"category": "preference", "rule": "旧候选", "scope": None, "reason": "旧版"}),
            ("chart", {"title": "每日新增事项", "type": "bar", "days": []}),
        ):
            h.execute(
                "INSERT INTO surface(id,kind,origin,message,payload,state) VALUES (?,?,?,?,?,?)",
                f"{kind}:old", kind, "client", reply["id"], json.dumps(payload), "已完成",
            )
        h.core.start()

        timeline = h.timeline()
        assert h.reply_to(sent["id"])["body"] == "已记住：我偏好简短的周报"
        assert timeline["memories"][0]["rule"] == "我偏好简短的周报"
        assert "chart" not in h.reply_to(sent["id"])["detail"]
        assert not any(item["id"].endswith(":old") for item in timeline["surfaces"])
        assert h.scalar("SELECT detail FROM message WHERE id=?", reply["id"]) == old_chart
        assert h.scalar("SELECT COUNT(*) FROM surface WHERE id LIKE '%:old'") == 2
    finally:
        core.stop()
