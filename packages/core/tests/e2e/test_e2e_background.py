import json
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest

from e2e.harness import CoreError, running


def test_conversation_registers_external_script_and_controls_it():
    code = """
[Console]::OutputEncoding=[Text.Encoding]::UTF8
@{ kind='notification'; text='后台任务已执行'; source='本地测试'; key='first' } | ConvertTo-Json -Compress
"""
    with TemporaryDirectory(prefix='yunyi-e2e-background-') as directory, running(Path(directory), steps=[
        {"kind": "tool", "name": "configure_background_task",
         "args": {"name": "定时观察", "code": code,
                  "result_contract":"custom","sample_result":{"kind":"notification","text":"后台任务已执行","source":"本地测试","key":"first"},
                  "schedule": {"kind": "interval", "seconds": 60}, "delivery": "notification"}},
        {"kind": "text", "text": "已登记。"},
    ]) as h:
        sent = h.chat("请建立后台任务，每分钟运行一次并通知我。")
        assert h.act(h.surface("execution_trust"), "grant_all")["applied"]
        task_id = f"task-{sent['id']}"
        h.wait_status(sent["id"], "完成")
        handoff = next(message for message in h.timeline()["messages"]
                       if message["role"] == "云仪" and message.get("reply_to") == sent["id"])
        assert handoff["detail"]["background_task"] == task_id
        task = h.core.request("background.get", {"id": task_id})
        assert task["runs"] == []
        assert task["source"] == sent["id"]
        assert task["state"] == "启用"
        h.core.request("background.action", {"id": task_id, "action": "run", "revision": task["revision"]})
        event = h.core.wait_event("reminder", lambda data: data["text"] == "后台任务已执行")
        assert event
        paused = h.core.request("background.action", {
            "id": task_id, "action": "pause", "revision": task["revision"],
        })
        assert paused["state"] == "暂停"
        assert paused["runs"][0]["state"] == "完成"


def test_external_observation_contract_survives_restart_and_respects_delivery():
    # 两种观察内容和策略均在外部：同一脚本契约无需专用核心工具。
    code = """
[Console]::OutputEncoding=[Text.Encoding]::UTF8
[Console]::Write([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'input.json')))
"""
    with TemporaryDirectory(prefix="yunyi-e2e-observations-") as directory, running(Path(directory)) as h:
        def register(name, delivery, grant=False):
            h.steps(
                {"kind": "tool", "name": "configure_background_task", "args": {
                    "name": name, "code": code,
                    "result_contract":"observation","sample_result":{"kind":"event","version":1,"id":"sample","source":"fixture","subject":"fixture","type":"alert","time":"2000-01-01T00:00:00Z","facts":{"value":1}},
                    "schedule": {"kind": "interval", "seconds": 3600}, "delivery": delivery,
                }},
                {"kind": "text", "text": "已登记。"},
            )
            sent = h.chat(f"请每小时观察{name}，按要求投递变化。")
            if grant:
                surface = h.wait_for(lambda: h.surface("execution_trust"), timeout=10)
                try:
                    assert h.act(surface, "grant_all")["applied"]
                except CoreError as error:
                    raise AssertionError(h.core._tail()) from error
            h.wait_status(sent["id"], "完成")
            return f"task-{sent['id']}"

        def inspect(task_id):
            return h.core.request("background.get", {"id": task_id})

        def observation_alerts():
            # 脚本故障另发任务修复通知，不能把它们计为重复的业务告警。
            details = {row["id"]: row["detail"] for row in h.timeline()["messages"]}
            return [event["message"] for event in h.core.named("reminder")
                    if details[event["message"]].get("source") != "任务修复"]

        def run_result(task_id, payload):
            task = inspect(task_id)
            folder = h.data_dir / "tasks" / task_id
            (folder / "input.json").write_text(json.dumps(payload), encoding="utf-8")
            previous = task["runs"][0]["id"] if task["runs"] else None

            def start():
                try:
                    h.core.request("background.action", {
                        "id": task_id, "action": "run", "revision": task["revision"],
                    })
                except CoreError as error:
                    if "正在运行" not in str(error):
                        raise
                    return False
                return True

            h.wait_for(start)
            return h.wait_for(
                lambda: (after := inspect(task_id))["runs"]
                and after["runs"][0]["id"] != previous
                and after["runs"][0]["state"] != "运行中"
                and after,
            )

        def event(identifier, minute, kind="alert", **data):
            return {
                "kind": "event", "version": 1, "id": identifier,
                "source": "local-device", "subject": "memory", "type": kind,
                "time": f"2026-12-04T05:{minute:02}:00Z",
                "facts": {"usage_percent": 91 if kind == "alert" else 78, "threshold_percent": 85},
                **data,
            }

        memory_watch = register("内存观察", "notification", grant=True)
        first = event("a1", 1)
        assert run_result(memory_watch, first)["observations"][0]["disposition"] == "opened"
        alerted, _ = h.core.wait_event("reminder", lambda data: "内存观察" in data["text"])
        assert h.message(alerted["message"])["detail"]["observation"]["facts"]["usage_percent"] == 91
        assert len(run_result(memory_watch, first)["observations"]) == 1
        assert run_result(memory_watch, event("a2", 2))["observations"][0]["disposition"] == "ongoing"
        assert run_result(memory_watch, event("invalid", 3, facts={"usage_percent": []}))["runs"][0]["state"] == "失败"
        assert run_result(memory_watch, {"kind": "failed"})["runs"][0]["state"] == "失败"
        assert len(inspect(memory_watch)["observations"]) == 2

        h.core.stop()
        h.core.start()
        recovered = run_result(memory_watch, event("r1", 4, "recovered"))
        assert recovered["observations"][0]["disposition"] == "recovered"
        assert "已恢复" in h.message(recovered["observations"][0]["message"])["body"]
        assert run_result(memory_watch, event("late", 3))["observations"][0]["disposition"] == "stale"
        assert observation_alerts() == [alerted["message"]]
        reopened = run_result(memory_watch, event("a3", 5))
        assert reopened["observations"][0]["disposition"] == "opened"
        h.core.wait_event("reminder", lambda data: data["message"] == reopened["observations"][0]["message"])

        paused = h.core.request("background.action", {
            "id": memory_watch, "action": "pause", "revision": reopened["revision"],
        })
        assert paused["state"] == "暂停" and paused["due"] is None
        with pytest.raises(CoreError, match="只有启用的后台任务可以立即运行"):
            h.core.request("background.action", {
                "id": memory_watch, "action": "run", "revision": paused["revision"],
            })
        after_pause = inspect(memory_watch)
        assert after_pause["runs"] == paused["runs"]
        assert after_pause["observations"] == paused["observations"]
        assert observation_alerts() == [alerted["message"], reopened["observations"][0]["message"]]

        build_watch = register("构建观察", "conversation")
        other = run_result(build_watch, event(
            "a1", 1, source="local-build", subject="build", facts={"status": "failed", "attempt": 1},
        ))["observations"][0]
        assert other["disposition"] == "opened"
        assert h.message(other["message"])["detail"]["observation"]["facts"]["status"] == "failed"
        assert observation_alerts() == [alerted["message"], reopened["observations"][0]["message"]]


def _configure(**kwargs):
    return {"kind": "tool", "name": "configure_background_task",
            "args": {"name": "内存监控", "schedule": {"kind": "interval", "seconds": 3600},
                     "delivery": "notification", "result_contract":"custom","sample_result":{"kind":"silent"}, **kwargs}}


def test_failed_setup_shows_cause_and_replay_only_commits_one_task():

    same = _configure(code="""@{kind='silent'} | ConvertTo-Json -Compress""")
    with TemporaryDirectory(prefix="yunyi-e2e-setup-") as directory, running(Path(directory)) as h:
        # Stage a syntax failure with the production parser; the failed run never exposes an enabled task.
        h.steps(_configure(code="function {"))
        sent = h.chat("创建一个定时任务，每小时整理状态，不需要立即运行。")
        approval = h.wait_for(lambda: h.surface("execution_trust"))
        with pytest.raises(CoreError, match="登记任务失败：PowerShell 脚本语法检查失败"):
            h.act(approval, "grant_all")
        h.wait_status(sent["id"], "失败")
        assert h.core.request("background.get")["items"] == []
        folder = h.data_dir / "tasks" / f"task-{sent['id']}"
        assert len(list(folder.glob("script-*.ps1"))) == 1

        # Make the valid version pre-exist exactly as a staging crash would leave it.
        import hashlib
        content = same["args"]["code"].encode("utf-8-sig")
        staged = folder / f"script-{hashlib.sha256(content).hexdigest()}.ps1"
        staged.write_bytes(content)
        timestamp = staged.stat().st_mtime_ns
        h.steps(same, same, {"kind": "text", "text": "已登记，按计划运行。"})
        h.core.request("chat.retry", {"id": sent["id"]})
        h.wait_status(sent["id"], "完成")
        tasks = h.core.request("background.get")["items"]
        assert len(tasks) == 1 and tasks[0]["source"] == sent["id"] and tasks[0]["revision"] == 1
        task = h.core.request("background.get", {"id": tasks[0]["id"]})
        assert task["runs"] == [] and task["script"] == staged.name
        assert staged.stat().st_mtime_ns == timestamp and len(list(folder.glob("script-*.ps1"))) == 2

        h.steps(_configure(code="@{kind='silent'} | ConvertTo-Json",
                           task_id=task["id"], revision=task["revision"]),
                {"kind": "text", "text": "已更新原任务。"})
        changed = h.chat("修改刚才的定时任务，更新脚本，不要再创建一个。")
        h.wait_status(changed["id"], "完成")
        tasks = h.core.request("background.get")["items"]
        assert len(tasks) == 1 and tasks[0]["id"] == task["id"] and tasks[0]["revision"] == 2


def test_memory_threshold_first_sample_and_no_duplicate_alert(monkeypatch):
    from datetime import datetime
    import os
    import shlex
    import shutil
    import sys

    if sys.platform == "win32":
        pytest.skip("精确边界用可控 CIM 输入；安装版另验真实物理内存采集")
    pwsh = shutil.which("pwsh")
    if not pwsh:
        pytest.skip("需要本机真实 PowerShell")
    with TemporaryDirectory(prefix="yunyi-e2e-first-sample-") as directory:
        path = Path(directory)
        fixture = path / "fixture-bin"
        fixture.mkdir()
        probe = path / "probe.ps1"
        probe.write_text("""param([string]$Entry)
function Get-CimInstance {
    param([string]$ClassName)
    if ($ClassName -ne 'Win32_OperatingSystem') { throw 'unexpected source' }
    $value = [IO.File]::ReadAllText((Join-Path $PWD 'sample.txt'))
    if ($value -eq 'error') { throw 'fixture source unavailable' }
    @{ TotalVisibleMemorySize=10000; FreePhysicalMemory=(10000 - 100 * [int]$value) }
}
. $Entry
""", encoding="utf-8")
        # Replace only the Windows hardware input; parser, sampling arithmetic, scheduling,
        # SQLite, result validation and notification are production code.
        shell = fixture / "pwsh"
        shell.write_text(
            '#!/bin/sh\n'
            f'if [ "$3" = "-File" ]; then exec {shlex.quote(pwsh)} -NoProfile -NonInteractive -File {shlex.quote(str(probe))} "$4"; fi\n'
            f'exec {shlex.quote(pwsh)} "$@"\n', encoding="utf-8")
        shell.chmod(0o700)
        monkeypatch.setenv("PATH", str(fixture) + os.pathsep + os.environ["PATH"])
        with running(path) as h:
            default_watch = _configure(observation="physical_memory", threshold=80)
            default_watch["args"].pop("schedule")
            h.steps(default_watch, {"kind": "text", "text": "已登记且完成首采。"})
            sent = h.chat("做一个内存监控，使用率超80%告诉我。")
            approval = h.wait_for(lambda: h.surface("execution_trust"))
            task_id = f"task-{sent['id']}"
            folder = h.data_dir / "tasks" / task_id
            folder.mkdir(parents=True, exist_ok=True)
            reading = folder / "sample.txt"
            reading.write_text("80", encoding="utf-8")
            assert h.act(approval, "grant_all")["applied"]
            h.wait_status(sent["id"], "完成")

            def read():
                return h.core.request("background.get", {"id": task_id})

            first = read()
            assert first["schedule"] == {"kind": "interval", "seconds": 60}
            assert len(first["runs"]) == 1 and first["runs"][0]["state"] == "完成"
            assert 60 <= (datetime.fromisoformat(first["due"]) -
                          datetime.fromisoformat(first["runs"][0]["scheduled"])).total_seconds() <= 70
            source = json.loads(first["runs"][0]["result"])
            assert source["facts"] == {"usage_percent": 80, "threshold_percent": 80}
            assert first["observations"][0]["disposition"] == "unchanged"
            assert first["first_sample"] == {"state": "完成", "reason": None}
            assert not h.core.named("reminder")
            saved = h.rows("SELECT first_run FROM background_setup WHERE source=?", sent["id"])[0]["first_run"]
            assert first["runs"][0]["id"] == saved

            def sample(value):
                reading.write_text(str(value), encoding="utf-8")
                task = read()
                last = task["runs"][0]["id"]
                h.core.request("background.action", {"id": task_id, "revision": task["revision"], "action": "run"})
                return h.wait_for(lambda: (row := read())["runs"][0]["id"] != last and
                                  row["runs"][0]["state"] != "运行中" and row)

            assert sample(81)["observations"][0]["disposition"] == "opened"
            h.core.wait_event("reminder", lambda event: "内存监控" in event["text"])
            assert sample(81)["observations"][0]["disposition"] == "ongoing"
            assert len(h.core.named("reminder")) == 1
            failed = sample("error")
            assert failed["runs"][0]["diagnostic"] == "脚本报告采集失败。"
            assert failed["observations"][0]["disposition"] == "ongoing"
            assert sample(79)["observations"][0]["disposition"] == "recovered"
            assert sample(81)["observations"][0]["disposition"] == "opened"
            h.core.wait_event("reminder", lambda event: event["message"] == read()["observations"][0]["message"])
            assert len(h.core.named("reminder")) == 2

            # A second device sample has no available reading; registration and
            # its failed automatic first run must remain independently visible.
            invalid = _configure(observation="physical_memory", threshold=80,
                                 schedule={"kind": "interval", "second": 120})
            repair = _configure(observation="physical_memory", threshold=80,
                                schedule={"kind": "interval", "seconds": 120})
            h.steps(invalid, repair, {"kind": "text", "text": "已登记，但首次采样失败。"})
            unavailable = h.chat("再做一个内存监控，每两分钟检查，使用率超过80%提醒我。")
            h.wait_status(unavailable["id"], "完成")
            task = h.core.request("background.get", {"id": f"task-{unavailable['id']}"})
            assert task["state"] == "启用"
            assert task["schedule"] == {"kind": "interval", "seconds": 120}
            assert len(task["runs"]) == 1 and task["runs"][0]["state"] == "失败"
            assert len(h.core.request("background.get")["items"]) == 2
            assert len(list((h.data_dir / "tasks" / task["id"]).glob("script-*.ps1"))) == 1
            assert task["runs"][0]["diagnostic"] == "脚本报告采集失败。"
            visible = next(item for item in h.timeline()["background"] if item["id"] == task["id"])
            assert visible["first_sample"] == {"state": "失败", "reason": "脚本报告采集失败。"}
            steps = h.core.request("runs.inspect", {"question": unavailable["id"]})["workScene"]["progress"][0]["steps"]
            assert any(step.get("summary") == "任务已登记，首次采样失败。" for step in steps)
            assert len(h.core.named("reminder")) == 2
