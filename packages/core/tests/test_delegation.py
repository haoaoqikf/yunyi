import os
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


def test_service_delegation_uses_global_gate_and_native_options(store, tmp_path, vault):
    from yunyi_core.service import Service

    script = Path(__file__).parent / "fixtures/acp_agent.py"
    app = Service(store.path.parent, lambda *_: None, vault, defer_polling=True)
    spawns = []

    def spawn(client, exe, **kwargs):
        spawns.append(exe)
        return spawn_executor(client, exe, str(script.resolve()), **kwargs)

    def card(kind, prefix=""):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            for surface in app.timeline()["surfaces"]:
                if surface["kind"] == kind and surface["id"].startswith(prefix) and surface["actions"]:
                    return surface
            time.sleep(0.04)
        pytest.fail(f"没有可操作的 {kind} 卡片")

    try:
        app.tasks.spawn = spawn
        app.tasks.configure(sys.executable)
        discarded = app.tasks.prepare("取消委托")["id"]
        app.handlers["task.confirm"](id=discarded, directory=str(tmp_path))
        first = card("execution_trust", f"trust-delegation:{discarded}")
        assert [a["id"] for a in first["actions"]] == ["grant_all", "cancel_task"]
        assert app.act(first["id"], "cancel_task", first["revision"])["applied"]
        assert not spawns

        task = app.tasks.prepare("写入")["id"]
        app.handlers["task.confirm"](id=task, directory=str(tmp_path))
        grant = card("execution_trust", f"trust-delegation:{task}")
        assert app.act(grant["id"], "grant_all", grant["revision"])["applied"]
        approval = card("approval", "permission:")
        assert [option["label"] for option in approval["payload"]["executor_options"]] == [
            "允许", "拒绝", "信任此目录"
        ]
        assert not (tmp_path / "result.txt").exists()
        assert not app.act(approval["id"], "allow", approval["revision"])["applied"]
        assert app.act(approval["id"], "executor_2", approval["revision"])["applied"]

        deadline = time.monotonic() + 10
        while time.monotonic() < deadline and not (tmp_path / "result.txt").exists():
            time.sleep(0.04)
        assert (tmp_path / "result.txt").read_text(encoding="utf-8") == "已授权"
        assert len(spawns) == 1

        waiting = app.tasks.prepare("等待取消")["id"]
        app.handlers["task.confirm"](id=waiting, directory=str(tmp_path))
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if any(
                m["body"] == "已收到任务" and m["detail"].get("task") == waiting
                for m in app.timeline()["messages"]
            ):
                break
            time.sleep(0.04)
        else:
            pytest.fail("委托没有收到任务")

        app.send("撤回全部授权")
        revoke = card("execution_trust", "trust:")
        assert app.act(revoke["id"], "revoke_all", revoke["revision"])["applied"]
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if any(t["id"] == waiting and t["state"] == "已取消" for t in app.timeline()["tasks"]):
                break
            time.sleep(0.04)
        else:
            pytest.fail("撤权后委托没有停止")
    finally:
        app.close()


@pytest.mark.parametrize(("reason", "state", "notice"), [
    ("max_tokens", "中断", "执行器达到输出上限，委托未完成。"),
    ("max_turn_requests", "中断", "执行器达到步骤请求上限，委托未完成。"),
    ("refusal", "中断", "执行器拒绝继续，委托未完成。"),
    ("cancelled", "已取消", None),
    ("end_turn", "完成", None),
])
def test_service_delegation_only_marks_normal_end_as_complete(
    store, tmp_path, vault, reason, state, notice,
):
    from yunyi_core.service import Service

    script = Path(__file__).parent / "fixtures/acp_agent.py"
    exe = Path(sys.executable)
    if exe.suffix.lower() != ".exe":
        executable_alias = tmp_path / "fixture-acp.exe"
        executable_alias.symlink_to(exe)
        exe = executable_alias
    app = Service(store.path.parent, lambda *_: None, vault, defer_polling=True)
    if os.name == "nt":
        spawn = spawn_executor
    else:
        from acp import spawn_agent_process

        def spawn(client, adapter, *args, **kwargs):
            return spawn_agent_process(client, adapter, *args, use_unstable_protocol=True, **kwargs)

    app.tasks.spawn = lambda client, adapter, **kwargs: spawn(
        client, adapter, str(script.resolve()), **kwargs,
    )
    try:
        app.trust.grant(0, {entry["id"]: entry["version"] for entry in app.trust.snapshot()["capabilities"]})
        app.tasks.configure(str(exe))
        task = app.tasks.prepare(reason)["id"]
        app.handlers["task.confirm"](id=task, directory=str(tmp_path))

        limit = time.monotonic() + 8
        while time.monotonic() < limit:
            history = app.handlers["timeline"]()
            texts = [row["body"] for row in history["messages"]
                     if row["role"] == "委托" and row["detail"].get("task") == task]
            if texts and texts[-1] in {"完成", "中断", "已取消"}:
                break
            time.sleep(0.03)
        else:
            pytest.fail("委托没有写入终态")

        assert history["tasks"][0]["state"] == state
        assert texts == (["已收到任务", notice, state] if notice else ["已收到任务", state])
    finally:
        app.close()


@pytest.mark.parametrize("case", ["握手时取消", "等待授权时退出", "重试时清空旧会话", "无审批选项", "无详细目标"])
def test_delegation_setup_and_approval_lifecycle(store, tmp_path, vault, case):
    from yunyi_core.service import Service

    script = Path(__file__).parent / "fixtures/acp_agent.py"
    exe = Path(sys.executable)
    if exe.suffix.lower() != ".exe":
        alias = tmp_path / "fixture-acp.exe"
        alias.symlink_to(exe)
        exe = alias
    app = Service(store.path.parent, lambda *_: None, vault, defer_polling=True)

    def spawn(client, executable, **kwargs):
        if os.name == "nt":
            return spawn_executor(client, executable, str(script), **kwargs)
        from acp import spawn_agent_process

        return spawn_agent_process(client, executable, str(script), use_unstable_protocol=True, **kwargs)

    app.tasks.spawn = spawn

    def wait(check, seconds=5):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            result = check()
            if result:
                return result
            time.sleep(0.025)
        pytest.fail(f"委托状态未更新：{case}")

    try:
        app.trust.grant(0, {entry["id"]: entry["version"] for entry in app.trust.snapshot()["capabilities"]})
        app.tasks.configure(str(exe))
        goal = {"等待授权时退出": "授权中断", "无审批选项": case, "无详细目标": case}.get(case, "中断")
        task = app.tasks.prepare(goal)["id"]
        start = lambda: app.handlers["task.confirm"](id=task, directory=str(tmp_path))
        state = lambda value: any(t["id"] == task and t["state"] == value for t in app.timeline()["tasks"])
        if case == "等待授权时退出":
            start()
            wait(lambda: state("中断"))
            card = wait(lambda: next((x for x in app.timeline()["surfaces"] if x["kind"] == "approval"), None))
            assert card["state"] == "已中断"
            assert not card["actions"]
            assert card["outcome"] == "执行器已退出，权限请求未执行"
        elif case == "无审批选项":
            start()
            wait(lambda: state("完成"))
            history = app.timeline()
            assert not (tmp_path / "result.txt").exists()
            assert not any(x["kind"] == "approval" for x in history["surfaces"])
            assert any("未提供可辨认的审批选项" in x["body"] for x in history["messages"])
        elif case == "无详细目标":
            start()
            card = wait(lambda: next((x for x in app.timeline()["surfaces"] if x["kind"] == "approval"), None))
            assert card["payload"]["executor"] == "claude"
            assert card["payload"]["target"] == []
            assert app.act(card["id"], "executor_1", card["revision"])["applied"]
            wait(lambda: state("完成"))
            assert not (tmp_path / "result.txt").exists()
        else:
            if case == "重试时清空旧会话":
                start()
                wait(lambda: state("中断"))
                assert app.timeline()["tasks"][0]["session"] == "mock-session"
            (tmp_path / "pause-init").touch()
            start()
            wait(lambda: (tmp_path / "handshake-started").is_file())
            assert app.timeline()["tasks"][0]["session"] is None
            app.handlers["task.cancel"](id=task)
            wait(lambda: state("已取消"), seconds=3)
    finally:
        app.close()
