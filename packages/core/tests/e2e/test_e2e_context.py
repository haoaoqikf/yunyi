"""L1 上下文管理：滚动压缩、证据召回、记忆失效过滤、预算与焦点。"""

import json
import re

from e2e.harness import running
from yunyi_core import panels
from yunyi_core.components import normalized_component


def _prompt_text(body):
    return "\n".join(str(message.get("content")) for message in body["messages"])


def _summary_step(body):
    """按压缩请求里真实的来源编号生成摘要，模拟守规矩的模型。"""
    prompt = _prompt_text(body)
    sources = sorted({int(value) for value in re.findall(r'"id":\s*(\d+)', prompt)})
    return {
        "kind": "text",
        "text": json.dumps(
            {"summary": "此前记录了多次原始条件。", "sources": sources[:40]},
            ensure_ascii=False,
        ),
    }


def _scripted_step(body):
    """同一份脚本同时服务压缩、记忆提炼与聊天，避免后台维护争抢步骤。"""
    prompt = _prompt_text(body)
    if "将以下历史资料压缩为" in prompt:
        return _summary_step(body)
    if "仅从以下用户原话提取" in prompt:
        return {"kind": "text", "text": "[]"}
    return {"kind": "text", "text": "收到。"}


def test_background_compaction_publishes_checkpoint_with_real_sources(tmp_path):
    def prepare(h):
        for index in range(8):
            question = h.insert(
                "INSERT INTO message(role,body,status) VALUES ('用户',?,'完成')",
                "原始条件" * 200 + f"（第{index}次）",
            )
            h.insert(
                "INSERT INTO message(role,body,status,reply_to) VALUES ('云仪',?,'完成',?)",
                "记录。" * 200,
                question,
            )

    with running(tmp_path, window=8192, prepare=prepare,
                 steps=[_scripted_step] * 6) as h:
        # 启动时的后台维护先压缩已完成的旧消息。
        checkpoint = h.wait_for(
            lambda: h.rows("SELECT * FROM conversation_checkpoint"),
            timeout=60,
            message="后台没有生成滚动摘要",
        )[-1]
        body = json.loads(checkpoint["body"])
        assert body["summary"] == "此前记录了多次原始条件。"
        assert body["sources"]
        total = h.scalar("SELECT COUNT(*) FROM message")
        assert set(body["sources"]) <= set(range(1, total + 1))
        assert set(body["sources"]) <= set(body["dependencies"])

        sent = h.chat("总结一下")
        assert h.reply_to(sent["id"])["body"] == "收到。"
        # 压缩没有破坏时间线，检查点仍可追溯。
        assert h.scalar("SELECT COUNT(*) FROM conversation_checkpoint") >= 1
        for row in h.rows("SELECT body FROM conversation_checkpoint"):
            stored = json.loads(row["body"])
            assert set(stored["sources"]) <= set(stored["dependencies"])


def test_recall_prefers_hit_evidence_and_drops_invalidated_memory(tmp_path):
    def prepare(h):
        early = h.insert(
            "INSERT INTO message(role,body,status) VALUES ('用户',?,'完成')",
            "云杉样本的移交时间后来怎么定的？",
        )
        h.insert(
            "INSERT INTO message(role,body,status,reply_to) VALUES ('云仪',?,'完成',?)",
            "周四十七点整，白色封套。",
            early,
        )
        source = h.insert(
            "INSERT INTO message(role,body,status) VALUES ('用户',?,'完成')",
            "请记住：我偏好简短的周报",
        )
        stale = h.insert(
            "INSERT INTO message(role,body,status,reply_to) VALUES ('云仪',?,'完成',?)",
            "周报草稿：本周完成了三项工作。",
            source,
        )
        # 这条回答依赖的偏好已经被停用，不应再作为证据。
        h.execute(
            "INSERT INTO memory(rule,enabled,source) VALUES ('我偏好简短的周报',0,?)",
            source,
        )
        h.execute(
            "UPDATE message SET detail=? WHERE id=?",
            json.dumps({"memory_sources": [source]}, ensure_ascii=False),
            stale,
        )
        for index in range(20):
            noise = h.insert(
                "INSERT INTO message(role,body,status) VALUES ('用户',?,'完成')",
                f"第 {index} 条无关整理。" + "无关记录。" * 20,
            )
            h.insert(
                "INSERT INTO message(role,body,status,reply_to) VALUES ('云仪',?,'完成',?)",
                "已整理。",
                noise,
            )

    def answer(body):
        # 启动时的记忆提炼也会调用模型；先按提炼协议作答，其余交给本轮聊天。
        prompt = _prompt_text(body)
        if "仅从以下用户原话提取" in prompt:
            return {"kind": "text", "text": "[]"}
        return {"kind": "text", "text": "周四十七点整。"}

    with running(tmp_path, prepare=prepare, steps=[answer] * 3) as h:
        sent = h.chat("云杉样本的移交时间是什么？")
        assert h.reply_to(sent["id"])["body"] == "周四十七点整。"

        requests = [
            _prompt_text(request["body"])
            for request in h.provider.requests
            if "云杉样本的移交时间是什么" in json.dumps(request["body"], ensure_ascii=False)
        ]
        assert requests, "没有找到本轮聊天请求"
        assert "周四十七点整" in requests[-1]
        assert "周报草稿：本周完成了三项工作。" not in requests[-1]


def test_oversized_question_reports_budget_error_without_calling_the_model(tmp_path):
    with running(tmp_path, window=8192) as h:
        sent = h.chat("字" * 6000)

        row = h.message(sent["id"])
        assert row["status"] == "失败"
        assert "超出模型窗口" in row["detail"]["error"]
        assert h.provider.requests == []


def test_compact_mode_registers_only_history_tools(tmp_path):
    with running(tmp_path, window=8192,
                 steps=[{"kind": "text", "text": "收到。"}]) as h:
        h.chat("你好")
        assert len(h.provider.requests) == 1
        body = h.provider.requests[0]["body"]
        names = {tool["function"]["name"] for tool in body.get("tools") or []}
        assert "search_history" in names
        assert names <= {"search_history", "read_history"}


def test_panel_focus_is_validated_before_reaching_the_model(tmp_path):
    panel = normalized_component(panels.example_panel())

    def prepare(h):
        question = h.insert(
            "INSERT INTO message(role,body,status) VALUES ('用户',?,'完成')", "算一下复利"
        )
        h.insert(
            "INSERT INTO message(role,body,status,reply_to,detail) VALUES "
            "('云仪',?,'完成',?,?)",
            "看下面的估算。",
            question,
            json.dumps({"components": [panel]}, ensure_ascii=False),
        )
        return question

    with running(
        tmp_path,
        prepare=prepare,
        steps=[{"kind": "text", "text": "已按当前参数计算。"},
               {"kind": "text", "text": "已按问题回答。"}],
    ) as h:
        answer_id = h.scalar("SELECT id FROM message WHERE role='云仪'")
        focus = {
            "message": answer_id,
            "title": panel["title"],
            "state": {"monthly": 6000, "years": 20, "rate": 0.1},
            "metrics": [{"label": "预计最终资产", "text": "¥1"}],
            "label": "复利估算：每月 6000 元",
        }
        sent = h.chat("按上面的参数再算一遍", focus=focus)
        assert h.message(sent["id"])["detail"]["focus"]["state"]["monthly"] == 6000

        illegal = {**focus, "state": {"rate": 2}}
        sent = h.chat("这个焦点不成立", focus=illegal)
        assert "focus" not in h.message(sent["id"])["detail"]

        requests = {
            _prompt_text(request["body"]) for request in h.provider.requests
        }
        assert any("按上面的参数再算一遍" in text and "界面焦点是用户当前查看" in text
                   for text in requests)
        # 非法焦点被丢弃：本轮请求没有焦点说明；历史摘录里的旧焦点不算本轮焦点。
        assert not any("这个焦点不成立" in text and "界面焦点是用户当前查看" in text
                       for text in requests)
