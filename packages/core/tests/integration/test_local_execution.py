"""本地工具执行的端到端回归：真实 SDK、真实文件系统、真实 SQLite。"""

import json
from pathlib import Path

from yunyi_core.agent import tools

from fixtures.fake_provider import FakeProvider
from support import harness
from yunyi_core.service import Service


def workspace(app, path):
    app.handlers["workspace.configure"](path=str(path))


def pending(app):
    data = app.handlers["timeline"]()
    approvals = [s for s in data["surfaces"] if s["kind"] == "execution_trust"]
    assert len(approvals) == 1, data["surfaces"]
    surface = approvals[0]
    assert surface["phase"] == "pending"
    assert surface["actions"]
    assert surface["message"] == data["messages"][0]["id"]
    return surface


def decide(app, surface, action):
    return app.handlers["surface.act"](
        id=surface["id"], action=action, revision=surface["revision"]
    )


def test_read_file_content_reaches_the_model(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    (work / "说明.txt").write_text("项目用 pytest 运行测试。", encoding="utf-8")
    with harness(tmp_path, vault) as (app, provider):
        workspace(app, work)
        provider.steps.extend(
            [
                {"kind": "tool", "name": "read_file", "args": {"path": "说明.txt"}},
                {"kind": "text", "text": "说明要求用 pytest。"},
            ]
        )
        app.handlers["chat.send"](text="读一下 说明.txt 并总结")
        assert decide(app, pending(app), "grant_all")["applied"]
        assert len(provider.requests) == 2
        second = json.dumps(provider.requests[1]["body"], ensure_ascii=False)
        assert "项目用 pytest 运行测试。" in second
        assert app.handlers["timeline"]()["messages"][-1]["body"] == "说明要求用 pytest。"


def test_write_waits_for_global_trust_and_cancellation_keeps_file(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        workspace(app, work)
        provider.steps.extend(
            [
                {
                    "kind": "tool",
                    "name": "write_file",
                    "args": {"path": "笔记.md", "content": "结论"},
                },
                {"kind": "text", "text": "已取消写入。"},
            ]
        )
        app.handlers["chat.send"](text="把结论写到 笔记.md")
        approval = pending(app)
        assert [a["id"] for a in approval["actions"]] == ["grant_all", "cancel_task"]
        assert not (work / "笔记.md").exists()

        decide(app, approval, "cancel_task")
        assert not (work / "笔记.md").exists()
        data = app.handlers["timeline"]()
        assert [s for s in data["surfaces"] if s["kind"] == "execution_trust" and s["actions"]] == []
        assert data["messages"][0]["status"] == "已取消"
        assert not app.trust.permits("files")
        assert len(provider.requests) == 1


def test_approval_writes_file_once(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        workspace(app, work)
        provider.steps.extend(
            [
                {
                    "kind": "tool",
                    "name": "write_file",
                    "args": {"path": "笔记.md", "content": "结论"},
                },
                {"kind": "text", "text": "已写入。"},
            ]
        )
        app.handlers["chat.send"](text="把结论写到 笔记.md")
        approval = pending(app)
        assert decide(app, approval, "grant_all")["applied"] is True
        assert (work / "笔记.md").read_text(encoding="utf-8") == "结论"
        again = decide(app, approval, "grant_all")
        assert again["applied"] is False
        assert again["surface"]["actions"] == []


def test_trash_moves_file_out_of_place(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    (work / "旧稿.txt").write_text("旧内容", encoding="utf-8")
    with harness(tmp_path, vault) as (app, provider):
        workspace(app, work)
        provider.steps.extend(
            [
                {"kind": "tool", "name": "move_to_trash", "args": {"paths": ["旧稿.txt"]}},
                {"kind": "text", "text": "已移入回收站。"},
            ]
        )
        app.handlers["chat.send"](text="把 旧稿.txt 移到回收站")
        approval = pending(app)
        assert decide(app, approval, "grant_all")["applied"] is True
        assert not (work / "旧稿.txt").exists()
        assert app.handlers["timeline"]()["messages"][-1]["body"] == "已移入回收站。"


def test_denied_command_creates_no_side_effect(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        workspace(app, work)
        provider.steps.extend(
            [
                {
                    "kind": "tool",
                    "name": "start_command",
                    "args": {"command": "cmd /c echo made > made.txt"},
                },
                {"kind": "text", "text": "已拒绝执行。"},
            ]
        )
        app.handlers["chat.send"](text="执行命令生成 made.txt")
        approval = pending(app)
        assert decide(app, approval, "cancel_task")["applied"] is True
        assert not (work / "made.txt").exists()
        assert app.handlers["timeline"]()["messages"][0]["status"] == "已取消"


def test_context_limit_reports_actual_cause(tmp_path, vault, monkeypatch):
    from pydantic_ai.exceptions import UsageLimitExceeded
    from yunyi_core.agent.models import BudgetedModel

    async def count_tokens(*_args, **_kwargs):
        raise UsageLimitExceeded("超过测试上下文容量")

    monkeypatch.setattr(BudgetedModel, "count_tokens", count_tokens)
    with harness(tmp_path, vault) as (app, provider):
        app.handlers["chat.send"](text="查看关注事项")
        data = app.handlers["timeline"]()
        assert "上下文容量不足" in data["messages"][-1]["body"]
        assert not provider.requests


def test_cancel_pending_approval_marks_it_cancelled(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        workspace(app, work)
        provider.steps.extend(
            [
                {
                    "kind": "tool",
                    "name": "write_file",
                    "args": {"path": "取消.md", "content": "不应写入"},
                },
            ]
        )
        app.handlers["chat.send"](text="写一个文件")
        approval = pending(app)
        app.handlers["agent.cancel"](run=int(approval["id"].split(":")[1]))
        data = app.handlers["timeline"]()
        assert [s for s in data["surfaces"] if s["kind"] == "execution_trust" and s["actions"]] == []
        cancelled = [s for s in data["surfaces"] if s["kind"] == "execution_trust"][0]
        assert cancelled["state"] == "已取消"
        assert data["messages"][0]["status"] == "已取消"
        assert not (work / "取消.md").exists()


def test_pending_approval_survives_restart(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    provider = FakeProvider(
        "openai",
        [
            {
                "kind": "tool",
                "name": "write_file",
                "args": {"path": "重开.md", "content": "重开后写入"},
            },
            {"kind": "text", "text": "已写入。"},
        ],
    )
    provider.__enter__()
    app = Service(tmp_path / "data", lambda *_: None, vault)
    try:
        pid = app.providers.save(
            {
                "name": "假供应商",
                "api": "openai",
                "base_url": provider.base_url,
                "models": [{"id": "fake"}],
            },
            key="fixture-key",
        )["id"]
        app.providers.select(pid, "fake")
        workspace(app, work)
        app.handlers["chat.send"](text="写一个文件")
        approval = pending(app)
        app.close()

        reopened = Service(tmp_path / "data", lambda *_: None, vault)
        try:
            data = reopened.handlers["timeline"]()
            approvals = [s for s in data["surfaces"] if s["kind"] == "execution_trust"]
            assert [s["id"] for s in approvals] == [approval["id"]]
            assert approvals[0]["actions"]
            reopened.handlers["surface.act"](
                id=approval["id"],
                action="grant_all",
                revision=approvals[0]["revision"],
            )
            assert (work / "重开.md").read_text(encoding="utf-8") == "重开后写入"
        finally:
            reopened.close()
    finally:
        app.close()
        provider.__exit__(None, None, None)


def test_unconfigured_workspace_exposes_tools_and_defers_to_global_grant(tmp_path, vault, monkeypatch):
    (tmp_path / "说明.txt").write_text("用户目录内的说明", encoding="utf-8")
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend([
            {"kind": "tool", "name": "read_file", "args": {"path": "说明.txt"}},
            {"kind": "text", "text": "已读取。"},
        ])
        app.handlers["chat.send"](text="读一下用户目录下的说明.txt")
        assert decide(app, pending(app), "grant_all")["applied"]
        first = provider.requests[0]["body"]["tools"]
        names = {entry["function"]["name"] for entry in first}
        assert {"read_file", "read_computer_specs"} <= names
        assert {"write_file", "edit_file", "start_command"} <= names
        assert "用户目录内的说明" in json.dumps(provider.requests[1]["body"], ensure_ascii=False)


def test_computer_specs_reuses_global_grant_without_workspace(tmp_path, vault, monkeypatch):
    async def query():
        return '{"cpu": "test CPU"}'

    monkeypatch.setattr(tools, "query_computer_specs", query)
    with harness(tmp_path, vault) as (app, provider):
        app.trust.grant(0, {
            item["id"]: item["version"] for item in app.trust.snapshot()["capabilities"]
        })
        provider.steps.extend([
            {"kind": "tool", "name": "read_computer_specs", "args": {}},
            {"kind": "text", "text": "处理器为 test CPU。"},
        ])
        app.handlers["chat.send"](text="我的电脑的配置")
        timeline = app.handlers["timeline"]()
        assert "test CPU" in json.dumps(provider.requests[1]["body"], ensure_ascii=False)
        assert not [s for s in timeline["surfaces"] if s["kind"] in {"config", "execution_trust"}]


def test_revocation_blocks_subsequent_write(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        workspace(app, work)
        provider.steps.extend(
            [
                {"kind": "tool", "name": "write_file", "args": {"path": "first.txt", "content": "first"}},
                {"kind": "text", "text": "已写入。"},
                {"kind": "tool", "name": "write_file", "args": {"path": "second.txt", "content": "second"}},
            ]
        )
        app.send("写入 first.txt")
        assert decide(app, pending(app), "grant_all")["applied"]
        assert (work / "first.txt").exists()
        app.send("撤回全部授权")
        revoke = next(
            s for s in app.timeline()["surfaces"]
            if s["kind"] == "execution_trust" and s["payload"]["mode"] == "revoke"
        )
        assert decide(app, revoke, "revoke_all")["applied"]
        app.send("写入 second.txt")
        grants = [
            s for s in app.timeline()["surfaces"]
            if s["kind"] == "execution_trust" and s["payload"]["mode"] == "grant"
        ]
        assert len(grants) == 2
        assert grants[-1]["phase"] == "pending"
        assert not (work / "second.txt").exists()
        assert (work / "first.txt").read_text(encoding="utf-8") == "first"


def test_emergency_stop_terminates_running_powershell_job(tmp_path, vault):
    import time

    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        workspace(app, work)
        provider.steps.extend([
            {"kind": "tool", "name": "start_command", "args": {
                "command": "Set-Content started.txt started; Start-Sleep -Seconds 12; Set-Content finished.txt finished",
            }},
            {"kind": "text", "text": "已启动。"},
        ])
        app.send("启动测试命令")
        assert decide(app, pending(app), "grant_all")["applied"]
        deadline = time.monotonic() + 8
        while not (work / "started.txt").exists() and time.monotonic() < deadline:
            time.sleep(0.04)
        assert (work / "started.txt").exists()
        result = app.handlers["trust.emergency_stop"]()
        assert result["revoked"] and result["stop_requested"] == 1
        assert not app.trust.permits("terminal")
        deadline = time.monotonic() + 8
        end = None
        while time.monotonic() < deadline:
            with app.store.connect() as db:
                end = db.execute(
                    "SELECT detail FROM execution_audit WHERE action='finish' AND capability='terminal'"
                ).fetchone()
            if end:
                break
            time.sleep(0.04)
        assert end and json.loads(end[0]) == {"result": "已停止"}
        assert not (work / "finished.txt").exists()
