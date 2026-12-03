"""L1 权限与配置实例：全局授权、撤权、决策幂等、凭据通道与限制。"""

import json

import pytest

from e2e.harness import CoreError, running


def test_local_write_pauses_for_trust_then_continues(tmp_path):
    with running(
        tmp_path,
        workspace=True,
        steps=[
            {"kind": "tool", "name": "write_file",
             "args": {"path": "笔记.md", "content": "结论"}},
            {"kind": "text", "text": "已写入。"},
        ],
    ) as h:
        sent = h.chat("把结论写到笔记.md")

        assert h.message(sent["id"])["status"] == "等待授权"
        assert not (h.work / "笔记.md").exists()
        card = h.surface("execution_trust")
        assert card["payload"]["mode"] == "grant"
        assert [action["id"] for action in card["actions"]] == ["grant_all", "cancel_task"]

        result = h.act(card, "grant_all")
        assert result["applied"] is True
        assert (h.work / "笔记.md").read_text(encoding="utf-8") == "结论"
        assert h.message(sent["id"])["status"] == "完成"
        assert h.reply_to(sent["id"])["body"] == "已写入。"

        trust = json.loads(h.scalar(
            "SELECT value FROM settings WHERE name='execution_trust'"
        ))
        assert set(trust["granted"]) == {"files", "terminal", "background", "delegation"}
        assert h.scalar(
            "SELECT COUNT(*) FROM execution_audit WHERE action='grant'"
        ) == 1


def test_revocation_blocks_the_next_tool_call(tmp_path):
    with running(
        tmp_path,
        workspace=True,
        steps=[
            {"kind": "tool", "name": "write_file",
             "args": {"path": "笔记.md", "content": "结论"}},
            {"kind": "text", "text": "已写入。"},
            {"kind": "tool", "name": "write_file",
             "args": {"path": "第二份.md", "content": "再次"}},
            {"kind": "text", "text": "不会到达。"},
        ],
    ) as h:
        sent = h.chat("把结论写到笔记.md")
        assert h.act(h.surface("execution_trust"), "grant_all")["applied"] is True
        assert (h.work / "笔记.md").exists()

        stopped = h.core.request("trust.emergency_stop")
        assert stopped["revoked"] is True
        trust = json.loads(h.scalar(
            "SELECT value FROM settings WHERE name='execution_trust'"
        ))
        assert trust["granted"] == {}
        assert h.scalar(
            "SELECT COUNT(*) FROM execution_audit WHERE action='revoke'"
        ) >= 1

        second = h.chat("再写一份")
        assert h.message(second["id"])["status"] == "等待授权"
        assert not (h.work / "第二份.md").exists()


def test_decision_is_idempotent_and_stale_revision_is_not_applied(tmp_path):
    confirm = {"kind": "tool", "name": "request_confirmation",
               "args": {"question": "采用哪个方案？", "options": ["小改", "重构"]}}
    with running(
        tmp_path,
        steps=[confirm, {"kind": "text", "text": "收到。"},
               confirm, {"kind": "text", "text": "收到。"}],
    ) as h:
        sent = h.chat("先问我选择哪个方案")
        card = h.surface("decision")
        revision = card["revision"]

        first = h.act(card, "choose_1")
        assert first["applied"] is True
        assert h.message(sent["id"])["status"] == "完成"
        assert "用户选择：重构" in json.dumps(
            h.provider.requests[-1]["body"], ensure_ascii=False
        )

        again = h.act({**card, "revision": revision}, "choose_1")
        assert again["applied"] is False

        h.chat("再问我一次")
        second = h.surface("decision")
        stale = h.act({**second, "revision": 0}, "choose_0")
        assert stale["applied"] is False
        assert stale["surface"]["revision"] == second["revision"]
        assert h.act(second, "choose_0")["applied"] is True


def test_emergency_stop_cancels_a_task_waiting_for_a_decision(tmp_path):
    with running(
        tmp_path,
        steps=[{"kind": "tool", "name": "request_confirmation",
                "args": {"question": "执行吗？"}},
               {"kind": "text", "text": "不会到达。"}],
    ) as h:
        sent = h.chat("先问我再继续")
        card = h.surface("decision")

        stopped = h.core.request("trust.emergency_stop")
        assert stopped["revoked"] is True
        assert stopped["queued_cancelled"] >= 1
        assert h.message(sent["id"])["status"] == "已取消"
        assert h.act(card, "choose_0")["applied"] is False
        assert len(h.provider.requests) == 1


def test_pending_trust_survives_restart_and_can_be_granted(tmp_path):
    with running(
        tmp_path,
        workspace=True,
        steps=[
            {"kind": "tool", "name": "write_file",
             "args": {"path": "重开.md", "content": "重开后写入"}},
            {"kind": "text", "text": "已写入。"},
        ],
    ) as h:
        sent = h.chat("写一个文件")
        assert h.message(sent["id"])["status"] == "等待授权"
        card = h.surface("execution_trust")

        h.core.kill()
        h.core.start()

        assert h.message(sent["id"])["status"] == "等待授权"
        restored = h.surface("execution_trust")
        assert restored["id"] == card["id"]
        assert not (h.work / "重开.md").exists()

        assert h.act(restored, "grant_all")["applied"] is True
        assert (h.work / "重开.md").read_text(encoding="utf-8") == "重开后写入"
        assert h.reply_to(sent["id"])["body"] == "已写入。"


def test_secret_config_requires_secure_channel_and_stays_out_of_records(tmp_path):
    with running(
        tmp_path,
        steps=[{"kind": "tool", "name": "request_config",
                "args": {"item": "task_secret:sample"}},
               {"kind": "text", "text": "请填写只读凭据。"}],
    ) as h:
        h.chat("帮我配置 后台任务凭据")
        card = h.surface("config")
        assert card["container"] == "modal"

        with pytest.raises(CoreError, match="安全输入框"):
            h.act(card, "submit", value="ghp_e2e_secret", via="form")
        assert h.vault.get("task_secret:sample") is None

        result = h.act(card, "submit", value="ghp_e2e_secret", via="secret")
        assert result["applied"] is True
        assert result["surface"]["state"] == "已完成"
        assert h.vault.get("task_secret:sample") == "ghp_e2e_secret"

        timeline = json.dumps(h.timeline(), ensure_ascii=False)
        assert "ghp_e2e_secret" not in timeline
        requests = json.dumps(h.provider.requests, ensure_ascii=False)
        assert "ghp_e2e_secret" not in requests
