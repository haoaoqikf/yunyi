import base64
from datetime import datetime, timedelta, timezone
import json
import re
import shutil
import subprocess
from threading import Event
from types import SimpleNamespace

import pytest

from yunyi_core import background, conversation, checkpoints, memory_learning
from yunyi_core.errors import UserError
from yunyi_core.local_reminder import local_reminder_plan, requested_local_reminder
from yunyi_core.service import Service


QUESTION = "这是功能测试：请在1分钟后仅一次在对话中提醒我‘功能测试完成’，不要联网或发送到其他地方。完成后停止。"
RECEIVED = datetime(2026, 12, 20, 6, 40, 0, tzinfo=timezone.utc)


def test_literal_reminder_parser_does_not_execute_quoted_text_or_match_other_tasks():
    assert requested_local_reminder(QUESTION) == (60, "功能测试完成")
    assert requested_local_reminder("两分钟后提醒我「喝水」") == (120, "喝水")
    assert requested_local_reminder("1分钟后在微信提醒我「不要忘了」") is None
    assert requested_local_reminder("每1分钟提醒我「不要忘了」") is None
    assert requested_local_reminder("一分钟后查天气，然后在对话中提醒我「下雨」") is None
    assert requested_local_reminder(QUESTION + " 再给张趋势图") is None
    assert requested_local_reminder(f"请分析这句测试指令：{QUESTION}") is None
    assert requested_local_reminder(f"「{QUESTION}」") is None
    text = "“$([Console]::WriteLine('非法调用')); 中文”"
    schedule, script = local_reminder_plan("2026-12-20 06:40:00", 60, text)
    assert schedule == {"kind": "once", "at": "2026-12-20T06:41:00+00:00"}
    assert text not in script
    assert script_payload(script)["text"] == text


def script_payload(script):
    return json.loads(base64.b64decode(re.search(r"FromBase64String\('([A-Za-z0-9+/=]+)'\)", script)[1]))


_POWERSHELL = tuple(dict.fromkeys(shell for name in ("pwsh", "powershell")
                                  if (shell := shutil.which(name))))


@pytest.mark.parametrize("shell", _POWERSHELL or (None,))
def test_local_reminder_template_stdout_on_installed_powershell(tmp_path, shell):
    if shell is None:
        pytest.skip("PowerShell is not installed; the isolated collector fixture runs separately.")
    _, script = local_reminder_plan("2026-12-20 06:40:00", 60, "功能测试完成")
    path = tmp_path / "reminder.ps1"
    path.write_text(script, encoding="utf-8-sig")
    result = subprocess.run([shell, "-NoProfile", "-NonInteractive", "-File", str(path)],
                            capture_output=True, timeout=10, check=True)
    assert result.stdout == json.dumps(script_payload(script), ensure_ascii=False).encode("utf-8")
    assert not result.stderr


@pytest.mark.parametrize("scenario", ["delivered", "foreground-stop", "background-stop", "running-stop"])
def test_one_minute_conversation_reminder_lifecycle(store, vault, monkeypatch, scenario):
    # This fixture has its own DB, no model, no PowerShell, and no networking.
    stamp = RECEIVED
    monkeypatch.setattr(background, "now", lambda: stamp)
    monkeypatch.setattr(background, "check_script", lambda script: script_payload(script))
    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    original_message = conversation.message

    def dated_message(db, *args, **kwargs):
        result = original_message(db, *args, **kwargs)
        if args[0] == "用户":
            db.execute("UPDATE message SET created=? WHERE id=?",
                       (RECEIVED.strftime("%Y-%m-%d %H:%M:%S"), result))
        return result

    monkeypatch.setattr(conversation, "message", dated_message)
    invocations, events = [], []
    collecting, finish_script = Event(), Event()
    monkeypatch.setattr(background.shutil, "which", lambda _: "isolated-fixture-powershell")

    def launch(args, **kwargs):
        assert kwargs["stdout"] == background.subprocess.PIPE
        assert kwargs["stderr"] == background.subprocess.DEVNULL
        with open(args[-1], encoding="utf-8-sig") as fh:
            payload = script_payload(fh.read())
        invocations.append((stamp.isoformat(), payload))
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")

        def collect(**kwargs):
            if scenario == "running-stop":
                collecting.set()
                assert finish_script.wait(5)
                return b"not JSON", b""
            return raw, b""

        return SimpleNamespace(communicate=collect, poll=lambda: 0, returncode=0)

    monkeypatch.setattr(background.subprocess, "Popen", launch)
    app = Service(store.path.parent, lambda *event: events.append(event), vault, defer_polling=True)
    discovery_wakes = []
    app.discovery.changed = lambda: discovery_wakes.append(True)
    monkeypatch.setattr(app.runtime, "answer", lambda *a, **kw: pytest.fail("Reminder tried to call a model."))
    try:
        app.trust.grant(0, {row["id"]: row["version"] for row in app.trust.snapshot()["capabilities"]})
        if scenario == "foreground-stop":
            parse = conversation.requested_local_reminder
            def stop_before_registration(body):
                with store.connect() as db:
                    current = db.execute("SELECT id FROM message WHERE role='用户'").fetchone()
                if current is not None:
                    assert app.chat.stop(current[0]) == {"requested": True}
                return parse(body)
            monkeypatch.setattr(conversation, "requested_local_reminder", stop_before_registration)
        result = app.handlers["chat.send"](QUESTION)
        source = result["id"]
        task = f"task-{source}"
        assert discovery_wakes == []
        if scenario == "foreground-stop":
            assert app.background.setup_result(source) is None
            with store.connect() as db:
                assert db.execute("SELECT status FROM message WHERE id=?", (source,)).fetchone()[0] == "已取消"
            return
        scheduled = "2026-12-20T06:41:00+00:00"
        row = app.background.get(task)
        assert row["due"] == scheduled
        assert row["delivery"] == "conversation"
        assert row["runs"] == [] and invocations == []
        assert not app.chat.stop(source)["requested"]
        with store.connect() as db:
            reply = db.execute("SELECT body,detail FROM message WHERE reply_to=?", (source,)).fetchone()
            assert "一次对话提醒：本地时间" in reply["body"]
            assert json.loads(reply["detail"])["background_task"] == task
            assert json.loads(reply["detail"])["local_reminder"] is True
            assert memory_learning._turns(db, 0) == []
            assert app.discovery._dialogue(db) == []
        # Same question identity preserves the existing plan even if retried late.
        stamp += timedelta(seconds=59)
        setup = app.background.setup_result(source)
        assert app.background.configure(source, "不应生效", None, None, 30, "conversation") == setup
        app.background.tick()
        assert invocations == []
        if scenario == "background-stop":
            app.background.action(task, "stop", row["revision"])
        stamp += timedelta(seconds=1)
        app.background.tick()
        active = app.background.running.get(task)
        if scenario == "running-stop":
            assert active is not None and collecting.wait(5)
            assert app.handlers["background.stop_run"](task=task, run=active[2]) == {"requested": True}
            finish_script.set()
        if active:
            active[0].join(5)
            assert not active[0].is_alive()
        stamp += timedelta(minutes=1)
        app.background.tick()
        final = app.background.get(task)
        delivery = [event for event in events if event[0] == "reminder"]
        assert not delivery  # This is conversation-only; no notification event.
        with store.connect() as db:
            delivered = db.execute(
                "SELECT body,detail FROM message WHERE json_extract(detail,'$.run') IS NOT NULL"
            ).fetchall()
        if scenario == "background-stop":
            assert final["state"] == "已停止" and invocations == [] and not delivered
        elif scenario == "running-stop":
            assert final["state"] == "启用" and final["due"] is None
            assert final["runs"][0]["state"] == "已停止"
            assert final["runs"][0]["diagnostic"] is None
            assert not delivered
        else:
            assert final["state"] == "已停止" and final["due"] is None
            with pytest.raises(UserError, match="只有启用的后台任务"):
                app.background.action(task, "run", final["revision"])
            with pytest.raises(UserError, match="这条一次性提醒已完成"):
                app.background.action(task, "resume", final["revision"])
            app.background.tick()
            assert len(invocations) == len(final["runs"]) == len(delivered) == 1
            assert invocations[0][0] == final["runs"][0]["scheduled"] == scheduled
            assert final["runs"][0]["state"] == "完成"
            assert delivered[0]["body"] == "功能测试完成"
            assert json.loads(delivered[0]["detail"])["background_task"] == task
            assert json.loads(delivered[0]["detail"])["local_reminder"] is True
            with store.connect() as db:
                assert checkpoints.next_batch(db, None, 999, 4096)[1] == []
                before = len(app.discovery._dialogue(db))
                db.execute("INSERT INTO message(role,body,status) VALUES ('用户','下一条正常问题','完成')")
                assert len(app.discovery._dialogue(db)) == before + 1
    finally:
        finish_script.set()
        app.close()
