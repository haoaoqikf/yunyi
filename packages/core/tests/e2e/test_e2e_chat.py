"""L1 对话与时间线端到端：真实核心进程、真实 SQLite 与真实 HTTP 假供应商。"""

import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from e2e.harness import CoreError, running
from yunyi_core.protocol import COMPOSER_LIMITS


def test_cold_start_reports_ready_and_empty_timeline(tmp_path):
    with running(tmp_path) as h:
        assert h.core.request("status") == {"ready": True}
        data = h.timeline()
        assert data["messages"] == []
        assert data["memories"] == []
        assert data["items"] == []
        assert data["tasks"] == []
        assert data["older"] is False
        assert data["newer"] is False


def test_stream_snapshots_and_saved_reply_agree(tmp_path):
    with running(tmp_path, steps=[{"kind": "text", "text": "收到。"}]) as h:
        sent = h.chat("你好")

        frames = h.core.named("chat.stream")
        assert len(frames) >= 2
        assert {frame["question"] for frame in frames} == {sent["id"]}
        assert [frame["seq"] for frame in frames] == sorted(
            frame["seq"] for frame in frames
        )
        assert frames[0]["body"] == ""
        for frame in frames:
            assert {"question", "seq", "body", "components"} <= set(frame)

        row = h.message(sent["id"])
        assert row["status"] == "完成"
        reply = h.reply_to(sent["id"])
        assert reply["body"] == "收到。"
        assert reply["detail"].get("partial") is None
        assert frames[-1]["body"] == reply["body"]


def test_components_are_saved_with_the_reply(tmp_path):
    steps = {"type": "panel", "title": "步骤", "layout": {
        "type": "disclosure", "items": [{"label": "开始", "detail": "打开设置。"}],
    }}
    answer = json.dumps(
        {"body": "结论", "components": [steps]}, ensure_ascii=False
    )
    with running(tmp_path, steps=[{"kind": "text", "text": answer}]) as h:
        sent = h.chat("给我三个步骤")

        reply = h.reply_to(sent["id"])
        assert reply["body"] == "结论"
        components = reply["detail"]["components"]
        assert len(components) == 1
        assert components[0]["layout"]["type"] == "disclosure"
        assert components[0]["title"] == steps["title"]

        frames = h.core.named("chat.stream")
        assert frames[-1]["components"][0]["layout"]["type"] == "disclosure"


def test_provider_failure_is_retryable_on_the_same_question(tmp_path):
    with running(tmp_path, steps=[{"kind": "text", "text": "恢复回答"}]) as h:
        h.provider.fail_status = 500
        sent = h.chat("会失败吗")

        row = h.message(sent["id"])
        assert row["status"] == "失败"
        assert "500" in row["detail"]["error"]
        assert not [m for m in h.timeline()["messages"] if m.get("reply_to") == sent["id"]]

        h.provider.fail_status = None
        retried = h.core.request("chat.retry", {"id": sent["id"]})
        assert retried["reply_id"]
        assert h.message(sent["id"])["status"] == "完成"
        assert h.reply_to(sent["id"])["body"] == "恢复回答"


def test_paging_returns_strictly_older_messages(tmp_path):
    def prepare(h):
        for index in range(120):
            h.execute(
                "INSERT INTO message(role,body,status) VALUES ('用户',?,'完成')",
                f"第{index}条",
            )

    with running(tmp_path, prepare=prepare) as h:
        latest = h.timeline()
        assert latest["older"] is True
        assert len(latest["messages"]) == 100
        assert [row["id"] for row in latest["messages"]] == sorted(
            row["id"] for row in latest["messages"]
        )

        earlier = h.timeline(at=latest["messages"][0]["id"] - 1)
        assert earlier["older"] is False
        assert earlier["newer"] is True
        assert len(earlier["messages"]) == 20
        overlap = {row["id"] for row in earlier["messages"]} & {
            row["id"] for row in latest["messages"]
        }
        assert overlap == set()
        assert earlier["messages"][-1]["id"] < latest["messages"][0]["id"]


def test_invalid_input_is_rejected_without_touching_the_timeline(tmp_path):
    with running(tmp_path) as h:
        with pytest.raises(CoreError, match="请输入指令或问题"):
            h.chat("   ")
        with pytest.raises(CoreError, match="指令原文超过"):
            h.chat("字" * (COMPOSER_LIMITS["inputBytes"] // 3 + 1))
        with pytest.raises(CoreError, match="未知的核心操作"):
            h.core.request("no-such-method")

        # 拒绝之后核心仍按行继续服务。
        assert h.core.request("status") == {"ready": True}
        assert h.timeline()["messages"] == []


def test_anthropic_protocol_streams_and_saves_the_same_way(tmp_path):
    with running(tmp_path, api="anthropic",
                 steps=[{"kind": "text", "text": "收到。"}]) as h:
        sent = h.chat("你好")
        assert h.reply_to(sent["id"])["body"] == "收到。"
        assert h.core.named("chat.stream")
        chat_requests = [request for request in h.provider.requests
                         if request["path"].endswith("/messages")]
        assert len(chat_requests) == 1


def test_concurrent_questions_get_their_own_answers(tmp_path):
    def answer(body):
        # 第二个请求的历史摘录里也会出现前一个问题，按提示词末尾的当前问题作答。
        prompt = "\n".join(str(message.get("content")) for message in body["messages"])
        tail = prompt.rsplit('"问题"', 1)[-1]
        marker = "第一" if "第一个问题" in tail else "第二"
        return {"kind": "text", "text": marker + "个回答"}

    with running(tmp_path, steps=[answer, answer]) as h:
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(h.chat, ["第一个问题", "第二个问题"]))

        assert [h.reply_to(result["id"])["body"][:2] for result in results] == [
            "第一",
            "第二",
        ]
        assert len({result["id"] for result in results}) == 2
