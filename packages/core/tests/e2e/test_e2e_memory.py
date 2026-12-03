"""L1 记忆：显式保存、纠正停用与后台静默提炼。"""

import json
import re

from e2e.harness import running


def _prompt_text(body):
    return "\n".join(str(message.get("content")) for message in body["messages"])


def test_background_learning_stays_silent_for_weak_evidence(tmp_path):
    def model(body):
        prompt = _prompt_text(body)
        if "仅从以下用户原话提取" not in prompt:
            return {"kind": "text", "text": "收到。"}
        ids = [int(value) for value in re.findall(r'"id":\s*(\d+)', prompt.split("待分析原话：", 1)[1])]
        return {"kind": "text", "text": json.dumps([
            dict(kind="preference", rule="我偏好简短的周报", sources=ids[:2],
                 sensitive=False, inferred=False, conflict=False),
            dict(kind="preference", rule="我偏好科技新闻", sources=ids[2:3],
                 sensitive=False, inferred=True, conflict=False),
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
