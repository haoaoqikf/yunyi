"""本地工具执行的端到端回归：真实 SDK、真实文件系统、真实 SQLite。"""

import json

import pytest
from fixtures.fake_provider import FakeProvider
from support import harness
from yunyi_core.errors import UserError
from yunyi_core.service import Service


def workspace(app, path):
    app.handlers["workspace.configure"](path=str(path))


def pending(app):
    data = app.handlers["timeline"]()
    assert len(data["surfaces"]) == 1, data["surfaces"]
    surface = data["surfaces"][0]
    assert surface["can_decide"] is True
    assert surface["message"] == data["messages"][0]["id"]
    return {**surface, **surface["payload"]}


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
        assert len(provider.requests) == 2
        second = json.dumps(provider.requests[1]["body"], ensure_ascii=False)
        assert "项目用 pytest 运行测试。" in second
        assert app.handlers["timeline"]()["messages"][-1]["body"] == "说明要求用 pytest。"


def test_write_waits_for_approval_and_denial_keeps_file(tmp_path, vault):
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
        assert approval["tool_name"] == "write_file"
        assert "笔记.md" in approval["target"]
        assert not (work / "笔记.md").exists()

        app.handlers["surface.decide"](id=approval["id"], allow=False)
        assert not (work / "笔记.md").exists()
        data = app.handlers["timeline"]()
        assert [s for s in data["surfaces"] if s["can_decide"]] == []
        assert data["surfaces"][0]["state"] == "拒绝"
        assert data["messages"][0]["status"] == "完成"
        assert data["messages"][-1]["body"] == "已取消写入。"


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
        app.handlers["agent.approve"](
            run=approval["run"], approval=approval["tool_call_id"], allow=True
        )
        assert (work / "笔记.md").read_text(encoding="utf-8") == "结论"
        with pytest.raises(UserError, match="等待授权"):
            app.handlers["agent.approve"](
                run=approval["run"], approval=approval["tool_call_id"], allow=True
            )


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
        app.handlers["agent.approve"](
            run=approval["run"], approval=approval["tool_call_id"], allow=True
        )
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
        app.handlers["agent.approve"](
            run=approval["run"], approval=approval["tool_call_id"], allow=False
        )
        assert not (work / "made.txt").exists()
        assert app.handlers["timeline"]()["messages"][-1]["body"] == "已拒绝执行。"


def test_budget_limit_stops_the_run_and_offers_delegation(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        workspace(app, work)
        provider.steps.extend(
            [{"kind": "tool", "name": "list_items", "args": {}} for _ in range(20)]
        )
        app.handlers["chat.send"](text="一直查事项")
        data = app.handlers["timeline"]()
        assert data["messages"][0]["status"] == "完成"
        assert "上限" in data["messages"][-1]["body"]
        assert "Claude" in data["messages"][-1]["body"]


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
        app.handlers["agent.cancel"](run=approval["run"])
        data = app.handlers["timeline"]()
        assert [s for s in data["surfaces"] if s["can_decide"]] == []
        assert data["surfaces"][0]["state"] == "已取消"
        assert data["surfaces"][0]["payload"]["tool_name"] == "write_file"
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
                "models": ["fake"],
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
            assert [s["payload"]["tool_call_id"] for s in data["surfaces"]] == [
                approval["tool_call_id"]
            ]
            assert data["surfaces"][0]["can_decide"] is True
            reopened.handlers["surface.decide"](id=approval["id"], allow=True)
            assert (work / "重开.md").read_text(encoding="utf-8") == "重开后写入"
        finally:
            reopened.close()
    finally:
        app.close()
        provider.__exit__(None, None, None)


def test_local_tools_need_a_workspace(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend([{"kind": "text", "text": "请先在设置中选择本地工作目录。"}])
        app.handlers["chat.send"](text="读一下 C:/Windows/win.ini")
        body = json.dumps(provider.requests[0]["body"], ensure_ascii=False)
        assert "read_file" not in body
        assert app.handlers["timeline"]()["messages"][-1]["body"].startswith("请先在设置中")
