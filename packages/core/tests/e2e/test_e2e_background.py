from pathlib import Path
from tempfile import TemporaryDirectory

from e2e.harness import running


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
