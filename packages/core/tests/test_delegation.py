import sys
import time
from pathlib import Path

import pytest
from yunyi_core.conversation import timeline
from yunyi_core.delegation import Delegations
from yunyi_core.errors import UserError
from yunyi_core.process_tree import spawn_executor


@pytest.mark.parametrize(
    "goal,allow,state",
    [
        ("写入", False, "完成"),
        ("写入", True, "完成"),
        ("等待取消", False, "已取消"),
        ("忽略取消", False, "已取消"),
        ("中断", False, "中断"),
    ],
)
def test_real_stdio_mock(store, tmp_path, monkeypatch, goal, allow, state):
    monkeypatch.setenv("OPENAI_API_KEY", "must-not-inherit")
    script = Path(__file__).parent / "fixtures/acp_agent.py"

    def spawn(client, exe, **kwargs):
        return spawn_executor(client, exe, str(script.resolve()), **kwargs)

    tasks = Delegations(store, lambda *_: None, spawn)

    def wait(predicate):
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            with store.connect() as db:
                data = timeline(db)
            if predicate(data):
                return data
            time.sleep(0.04)
        pytest.fail(str(data))

    try:
        tasks.configure(sys.executable)
        id = tasks.prepare(goal)["id"]
        with pytest.raises(UserError, match="目录"):
            tasks.confirm(id, "")
        wait(lambda d: d["tasks"][0]["state"] == "等待确认")
        tasks.confirm(id, str(tmp_path))
        if goal == "写入":
            data = wait(
                lambda d: any(m["detail"].get("permission") for m in d["messages"])
            )
            permission = next(
                m["detail"]["permission"]
                for m in data["messages"]
                if m["detail"].get("permission")
            )
            tasks.decide(id, permission, allow)
        elif goal in {"等待取消", "忽略取消"}:
            wait(lambda d: any(m["body"] == "已收到任务" for m in d["messages"]))
            tasks.decide(id)
        data = wait(lambda d: d["tasks"][0]["state"] == state)
        assert any(m["body"] == "已收到任务" for m in data["messages"])
        assert (tmp_path / "result.txt").exists() == allow
        assert data["tasks"][0]["session"] == "mock-session"
    finally:
        tasks.close()
