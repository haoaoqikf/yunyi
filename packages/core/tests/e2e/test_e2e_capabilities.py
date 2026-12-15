"""能力自述和目录配置续跑的进程级回归。"""

import json
import re
import sys
from threading import Event
from time import monotonic, sleep

import pytest

from e2e.harness import CoreError, running
from yunyi_core.storage import Store, message


def seed_old_replies(harness):
    with Store(harness.data_dir).connect() as db:
        for question, answer in (
            ("你能编辑文件吗", "我没有编辑或写入文件的能力。"),
            ("你能通过终端查看吗", "我没有终端或执行命令的工具。"),
        ):
            mid = message(db, "用户", question)
            message(db, "云仪", answer, reply_to=mid)


def check_started_command(workdir):
    def next_step(body):
        output = body["messages"][-1]["content"]
        command_id = re.search(r"ID: ([\w-]+)", output).group(1)
        # 等待测试命令写出终态，再让模型替身通过工具读取结果。
        status = workdir / ".pydantic-ai-harness" / "shell" / command_id / "status.json"
        deadline = monotonic() + 5
        while monotonic() < deadline:
            if status.exists() and json.loads(status.read_text(encoding="utf-8"))["exit_code"] is not None:
                break
            sleep(0.05)
        return {"kind": "tool", "name": "check_command", "args": {"command_id": command_id}}
    return next_step


def test_overview_model_receives_live_state_and_history_without_action_tools(tmp_path):
    def answer(body):
        sent = json.dumps(body, ensure_ascii=False)
        assert all(word in sent for word in ("没有终端", "PowerShell", "需要确认授权"))
        assert {tool["function"]["name"] for tool in body["tools"]} == {"search_history", "read_history"}
        return {"kind": "text", "text": "刚才提到的硬件信息可以用 PowerShell 查询。"}

    with running(tmp_path, prepare=seed_old_replies, steps=[answer]) as h:
        overview = h.reply_to(h.chat("你能干什么？")["id"])["body"]
        assert overview == "刚才提到的硬件信息可以用 PowerShell 查询。"
        assert len(h.provider.requests) == 1
        assert h.surfaces() == []


@pytest.mark.parametrize("window, expected", [(8192, "紧凑模式"), (262144, "需要确认授权")])
def test_specific_capability_respects_current_window_and_trust(tmp_path, window, expected):
    def answer(body):
        assert expected in json.dumps(body, ensure_ascii=False)
        return {"kind": "text", "text": expected}

    with running(tmp_path, window=window, workspace=True, steps=[answer]) as h:
        question = h.chat("可以用终端查看硬件信息吗？")
        assert expected in h.reply_to(question["id"])["body"]
        assert len(h.provider.requests) == 1


@pytest.mark.parametrize("operation", ["write", "command"])
def test_explicit_task_directory_reuses_project_without_saving_a_default(tmp_path, operation):
    if operation == "command" and sys.platform != "win32":
        pytest.skip("验证 Windows PowerShell")
    text = "把项目结论写入笔记.md" if operation == "write" else "运行命令生成笔记.md"
    tool = (
        {"kind": "tool", "name": "write_file", "args": {"path": "笔记.md", "content": "done"}}
        if operation == "write" else
        {"kind": "tool", "name": "start_command",
         "args": {"command": "Set-Content -LiteralPath '笔记.md' -Value 'done'"}}
    )
    with running(tmp_path, steps=[
        tool,
        *([check_started_command(tmp_path / "work")] if operation == "command" else []),
        {"kind": "text", "text": "已完成操作。"},
        {"kind": "text", "text": "授权已就绪"},
        {"kind": "text", "text": "需要确认授权"},
    ]) as h:
        original = h.chat(f"在项目 `{h.work}` 中{text}")["id"]
        assert not h.surfaces("config")
        assert h.message(original)["status"] == "等待授权"
        assert not (h.work / "笔记.md").exists()
        assert h.act(h.surface("execution_trust"), "grant_all")["applied"]
        assert (h.work / "笔记.md").read_text(encoding="utf-8").strip() == "done"
        if operation == "command":
            output = h.scalar("SELECT detail FROM agent_step WHERE kind='result' AND title='check_command'")
            assert "[status: finished]" in output
        assert h.reply_to(original)["body"] == "已完成操作。"
        assert not [item for item in h.core.request("config.list")["items"]
                    if item["name"] == "local_workspace" and item["configured"]]
        query = "能用终端吗" if operation == "command" else "能编辑文件吗"
        assert "授权已就绪" in h.reply_to(h.chat(query)["id"])["body"]
        h.core.request("trust.emergency_stop")
        assert "需要确认授权" in h.reply_to(h.chat(query)["id"])["body"]


def test_unknown_project_asks_in_conversation_without_a_form(tmp_path):
    with running(tmp_path, steps=[
        {"kind": "tool", "name": "write_file", "args": {"path": "笔记.md", "content": "不得写入"}},
        {"kind": "text", "text": "没有选择项目。"},
    ]) as h:
        original = h.chat("把项目结论写入笔记.md")["id"]
        assert "告诉我项目名" in h.reply_to(original)["body"]
        assert not h.surfaces("config")
        assert len(h.provider.requests) == 2
        assert not (h.work / "笔记.md").exists()


def test_emergency_stop_invalidates_task_directory_approval(tmp_path):
    with running(tmp_path, steps=[
        {"kind": "tool", "name": "write_file", "args": {"path": "笔记.md", "content": "done"}},
    ]) as h:
        sent = h.chat(f"在项目 `{h.work}` 中把结论写入笔记.md")
        approval = h.surface("execution_trust")
        assert not h.surfaces("decision")
        h.core.request("trust.emergency_stop")
        assert not h.act(approval, "grant_all")["applied"]
        assert h.message(sent["id"])["status"] == "已取消"
        assert not (h.work / "笔记.md").exists()


def test_task_continues_past_previous_request_and_tool_limits(tmp_path):
    tools = [{"kind": "tool", "name": "list_items", "args": {}}] * 13
    with running(tmp_path, steps=[*tools, {"kind": "text", "text": "事项整理完毕。"}]) as h:
        sent = h.chat("整理我关注的事项")
        assert h.reply_to(sent["id"])["body"] == "事项整理完毕。"
        run = h.surface("run", pending=False)
        assert run["payload"]["calls"] == 13
        steps = h.core.request("runs.inspect", {"question": run["message"]})["workScene"]["progress"][0]["steps"]
        assert [step["summary"] for step in steps] == ["没有已登记的关注事项。"] * 13
        assert len(h.provider.requests) >= 14
        assert not run["actions"]
        assert not h.surfaces("delegation")


def test_stop_prevents_next_tool_call(tmp_path):
    requested = Event()
    release = Event()

    def next_call(_):
        requested.set()
        release.wait(10)
        return {"kind": "tool", "name": "list_items", "args": {}}

    first_tool = {"kind": "tool", "name": "list_items", "args": {}}
    with running(tmp_path, steps=[first_tool, next_call]) as h:
        request = h.core.submit("chat.send", {"text": "整理关注事项"})
        try:
            assert requested.wait(10), "模型尚未请求下一轮"
            run = h.surface("run")
            assert [action["id"] for action in run["actions"]] == ["stop"]
            assert h.act(run, "stop", revision=None)["applied"]
        finally:
            release.set()
        h.core.wait_response(request)
        settled = h.surface("run", pending=False)
        assert settled["payload"]["state"] == "已取消"
        assert not settled["actions"]
        steps = h.core.request("runs.inspect", {"question": run["message"]})["workScene"]["progress"][0]["steps"]
        assert len(steps) == 1
        assert steps[0]["state"] == "完成"
