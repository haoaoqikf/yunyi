"""L1 中断恢复：强杀核心后重开，确认部分回答可读且能原题重试。"""

from e2e.harness import running

DELAY = 10


def test_interrupted_stream_keeps_partial_and_retries_on_restart(tmp_path):
    with running(
        tmp_path,
        steps=[
            {"kind": "text", "text": "第一段已收到。", "delay": DELAY},
            {"kind": "text", "text": "重试后的回答"},
        ],
    ) as h:
        h.core.submit("chat.send", {"text": "慢慢回答"})

        # 正文先到达，随后供应商暂停；等核心把可读片段写进检查点后再模拟崩溃。
        h.core.wait_event(
            "chat.stream", lambda data: "第一段" in data["body"], timeout=30
        )
        h.wait_for(
            lambda: [row for row in h.rows("SELECT detail FROM message")
                     if "第一段" in (row["detail"] or "")],
            timeout=20,
            message="流式片段没有写入检查点",
        )
        h.core.kill()
        h.core.start()

        rows = h.timeline()["messages"]
        assert len(rows) == 1
        user = rows[0]
        assert user["status"] == "失败"
        assert "中断" in user["detail"]["error"]
        assert "第一段已收到。" in user["detail"]["partial"]["body"]

        retried = h.core.request("chat.retry", {"id": user["id"]})
        assert retried["reply_id"]
        assert h.message(user["id"])["status"] == "完成"
        reply = h.reply_to(user["id"])
        assert reply["body"] == "重试后的回答"
        assert reply["detail"].get("partial") is None
