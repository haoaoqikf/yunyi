import json
from pathlib import Path
from tempfile import TemporaryDirectory

from e2e.harness import CoreError, running


def test_conversation_registers_external_script_and_controls_it():
    code = """
[Console]::OutputEncoding=[Text.Encoding]::UTF8
@{ kind='notification'; text='后台任务已执行'; source='本地测试'; key='first' } | ConvertTo-Json -Compress
"""
    with TemporaryDirectory(prefix='yunyi-e2e-background-') as directory, running(Path(directory), steps=[
        {"kind": "tool", "name": "write_background_script",
         "args": {"id": "sample", "filename": "v1.ps1", "code": code}},
        {"kind": "tool", "name": "save_background_task",
         "args": {"id": "sample", "name": "定时观察", "script": "v1.ps1",
                  "schedule": {"kind": "interval", "seconds": 60}, "delivery": "notification"}},
        {"kind": "text", "text": "已登记。"},
    ]) as h:
        sent = h.chat("请建立后台任务，每分钟运行一次并通知我。")
        assert h.act(h.surface("execution_trust"), "grant_all")["applied"]
        task = h.core.request("background.get", {"id": "sample"})
        assert task["source"] == sent["id"]
        assert task["state"] == "启用"
        h.core.request("background.action", {"id": "sample", "action": "run", "revision": task["revision"]})
        event = h.core.wait_event("reminder", lambda data: data["text"] == "后台任务已执行")
        assert event
        paused = h.core.request("background.action", {
            "id": "sample", "action": "pause", "revision": task["revision"],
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
        def register(task_id, name, delivery):
            h.steps(
                {"kind": "tool", "name": "write_background_script",
                 "args": {"id": task_id, "filename": "observer.ps1", "code": code}},
                {"kind": "tool", "name": "save_background_task", "args": {
                    "id": task_id, "name": name, "script": "observer.ps1",
                    "schedule": {"kind": "interval", "seconds": 3600}, "delivery": delivery,
                }},
                {"kind": "text", "text": "已登记。"},
            )
            sent = h.chat(f"请每小时观察{name}，按要求投递变化。")
            if task_id == "memory-watch":
                surface = h.wait_for(lambda: h.surface("execution_trust"), timeout=10)
                try:
                    assert h.act(surface, "grant_all")["applied"]
                except CoreError as error:
                    raise AssertionError(h.core._tail()) from error
            return h.wait_status(sent["id"], "完成")

        def inspect(task_id):
            return h.core.request("background.get", {"id": task_id})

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

        register("memory-watch", "内存观察", "notification")
        first = event("a1", 1)
        assert run_result("memory-watch", first)["observations"][0]["disposition"] == "opened"
        alerted, _ = h.core.wait_event("reminder", lambda data: "内存观察" in data["text"])
        assert h.message(alerted["message"])["detail"]["observation"]["facts"]["usage_percent"] == 91
        assert len(run_result("memory-watch", first)["observations"]) == 1
        assert run_result("memory-watch", event("a2", 2))["observations"][0]["disposition"] == "ongoing"
        assert run_result("memory-watch", event("invalid", 3, facts={"usage_percent": []}))["runs"][0]["state"] == "失败"
        assert run_result("memory-watch", {"kind": "failed"})["runs"][0]["state"] == "失败"
        assert len(inspect("memory-watch")["observations"]) == 2

        h.core.stop()
        h.core.start()
        recovered = run_result("memory-watch", event("r1", 4, "recovered"))
        assert recovered["observations"][0]["disposition"] == "recovered"
        assert "已恢复" in h.message(recovered["observations"][0]["message"])["body"]
        assert run_result("memory-watch", event("late", 3))["observations"][0]["disposition"] == "stale"
        assert len(h.core.named("reminder")) == 1
        reopened = run_result("memory-watch", event("a3", 5))
        assert reopened["observations"][0]["disposition"] == "opened"
        h.core.wait_event("reminder", lambda data: data["message"] == reopened["observations"][0]["message"])

        paused = h.core.request("background.action", {
            "id": "memory-watch", "action": "pause", "revision": reopened["revision"],
        })
        assert paused["state"] == "暂停" and paused["due"] is None
        after_pause = run_result("memory-watch", event("not-delivered", 6, "recovered"))
        assert all(item["id"] != "not-delivered" for item in after_pause["observations"])
        assert len(h.core.named("reminder")) == 2

        register("build-watch", "构建观察", "conversation")
        other = run_result("build-watch", event(
            "a1", 1, source="local-build", subject="build", facts={"status": "failed", "attempt": 1},
        ))["observations"][0]
        assert other["disposition"] == "opened"
        assert h.message(other["message"])["detail"]["observation"]["facts"]["status"] == "failed"
        assert len(h.core.named("reminder")) == 2
