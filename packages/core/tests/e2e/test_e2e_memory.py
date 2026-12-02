"""L1 记忆：显式保存、纠正停用、后台提炼候选与确认。"""

import json
import re

from e2e.harness import running


def _prompt_text(body):
    return "\n".join(str(message.get("content")) for message in body["messages"])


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


def test_background_learning_creates_a_confirmable_candidate(tmp_path):
    def model(body):
        prompt = _prompt_text(body)
        if "仅从以下用户原话提取" in prompt:
            ids = sorted({int(value) for value in re.findall(r'"id":\s*(\d+)', prompt)})
            return {
                "kind": "text",
                "text": json.dumps(
                    [
                        {
                            "kind": "preference",
                            "rule": "周报先给结论再看细节",
                            "sources": ids[:2],
                            "sensitive": False,
                            "inferred": False,
                            "conflict": False,
                        }
                    ],
                    ensure_ascii=False,
                ),
            }
        return {"kind": "text", "text": "收到。"}

    with running(tmp_path, steps=[model] * 12) as h:
        for index in range(8):
            h.chat(f"第{index}次：帮我整理周报")

        card = h.wait_for(
            lambda: next(
                (item for item in h.surfaces("memory_candidate")
                 if item["phase"] == "pending"),
                None,
            ),
            timeout=60,
            message="后台提炼没有生成记忆候选",
        )
        assert card["payload"]["rule"] == "周报先给结论再看细节"
        assert h.timeline()["memories"] == []

        result = h.act(card, "accept")
        assert result["applied"] is True
        assert result["surface"]["state"] == "已接受"

        memories = h.timeline()["memories"]
        assert len(memories) == 1
        assert memories[0]["rule"] == "周报先给结论再看细节"
        assert memories[0]["origin"] == "confirmed"
        assert memories[0]["kind"] == "preference"
