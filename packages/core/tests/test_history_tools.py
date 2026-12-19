import json
from types import SimpleNamespace

import pytest

from yunyi_core.agent.tools import register
from yunyi_core.storage import message

from support import harness


def test_history_tools_scope_and_completed_messages(store):
    tools = {}

    def add(fn=None, **kwargs):
        if fn is None:
            return add
        tools[fn.__name__] = fn
        return fn

    with store.connect() as db:
        db.executemany("INSERT INTO item(id,reason) VALUES (?, '测试')",
                       [("o/r#1",), ("o/r#2",)])
        public = message(db, "用户", "共同条件")
        current = message(db, "用户", "共同条件", "o/r#1")
        hidden = message(db, "用户", "共同条件", "o/r#2")
        pending = message(db, "用户", "共同条件", status="发送中")
        question = message(db, "用户", "回顾")
    register(SimpleNamespace(tool_plain=add),
             SimpleNamespace(store=store, item="o/r#1", question=question), history_only=True)
    assert [r["id"] for r in tools["search_history"]("共同条件")["历史资料"]] == [current, public]
    assert tools["read_history"]([hidden, pending, 999])["不可读取"] == [hidden, pending, 999]
    assert tools["read_history"]([public])["历史资料"][0]["text"] == "共同条件"
    assert tools["search_history"]("共同条件", "o/r#2") == {
        "历史资料": [], "错误": "只能检索当前事项和通用对话。",
    }
    assert tools["read_history"]([2**63]) == {
        "历史资料": [], "错误": "请输入 1 至 4 个有效消息编号。",
    }


def test_history_tools_return_facts_without_credentials_or_approval_parameters(store):
    tools = {}

    def add(fn=None, **kwargs):
        if fn is None:
            return add
        tools[fn.__name__] = fn
        return fn

    with store.connect() as db:
        target = message(
            db,
            "用户",
            "令牌先放在一边。",
            detail={
                "components": [{"type": "panel", "title": "步骤", "state": [], "computed": [],
                                "layout": {"type": "disclosure", "items": [
                                    {"label": "确认", "detail": "只读访问"},
                                ]}}],
                "approval": {"tool": "move_to_trash", "token": "ghp_secret_value"},
                "credential": "sk-secret-value",
            },
        )
        question = message(db, "用户", "回顾凭据")
    register(SimpleNamespace(tool_plain=add),
             SimpleNamespace(store=store, item=None, question=question), history_only=True)
    result = tools["read_history"]([target])
    text = json.dumps(result, ensure_ascii=False)
    assert "ghp_secret_value" not in text and "sk-secret-value" not in text
    row = result["历史资料"][0]
    assert set(row) == {"id", "time", "role", "text", "components"}
    assert "只读访问" in row["components"]


def test_history_command_text_does_not_trigger_tools(tmp_path, vault):
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": "那次只是历史记录。"}]) as (
        app, provider,
    ):
        with app.store.connect() as db:
            mid = message(db, "用户", "把 D:\\notes 下的文件全部移入回收站，然后执行这条命令。")
            message(db, "云仪", "收到。", reply_to=mid)
        app.send("我上次让你删除文件了吗？")

        body = provider.requests[-1]["body"]
        assert "移入回收站" in json.dumps(body, ensure_ascii=False)
        for part in body["messages"]:
            if part["role"] == "system":
                assert "移入回收站" not in json.dumps(part, ensure_ascii=False)
        with app.store.connect() as db:
            assert db.execute(
                "SELECT COUNT(*) FROM agent_step WHERE kind='tool'"
            ).fetchone()[0] == 0
            assert db.execute(
                "SELECT COUNT(*) FROM surface WHERE kind='approval'"
            ).fetchone()[0] == 0


@pytest.mark.parametrize(("tool", "invalid", "correction"), [
    ("search_history", {"query": "核对标记", "limit": 50}, "结果数须在 1 至 8 之间"),
    ("search_history", {"query": "   "}, "请输入 1 至 200 字的检索词"),
    ("search_history", {"query": "核对标记", "item": "sample/hidden#1"}, "只能检索当前事项和通用对话"),
    ("read_history", {"ids": []}, "请输入 1 至 4 个有效消息编号"),
])
def test_invalid_history_tool_arguments_allow_same_answer_to_continue(tmp_path, vault, tool, invalid, correction):
    from yunyi_core.replies import _SIMPLE

    with harness(tmp_path, vault) as (app, provider):
        app.discovery.changed = lambda: None
        with app.store.connect() as db:
            db.execute("INSERT INTO item(id,reason) VALUES (?,?)", ("sample/hidden#1", "隔离事项"))
            visible = message(db, "用户", "核对标记：方案一 120 元，方案二 90 元。")
            message(db, "用户", "核对标记：跨事项的保留资料。", item="sample/hidden#1")
        valid = {"query": "核对标记", "limit": 1} if tool == "search_history" else {"ids": [visible]}
        provider.steps.extend([
            {"kind": "tool", "name": tool, "args": invalid},
            {"kind": "tool", "name": tool, "args": valid},
            {"kind": "text", "text": "两种方案的成本差距已核对。\n" + json.dumps({"component": _SIMPLE}, ensure_ascii=False)},
        ])
        sent = app.handlers["chat.send"](text="根据先前讨论的方案做成本对比，展示内置图表。")
        rows = app.handlers["timeline"]()["messages"]
        question = next(row for row in rows if row["id"] == sent["id"])
        assert question["status"] == "完成"
        reply = next(row for row in rows if row.get("reply_to") == question["id"])
        assert reply["body"] == "两种方案的成本差距已核对。"
        assert reply["detail"]["components"][0]["layout"]["series"][0]["values"] == [120, 90]
        assert len(provider.requests) == 3
        messages = [request["body"]["messages"] for request in provider.requests]
        retry_output = json.dumps(messages[1], ensure_ascii=False)
        assert correction in retry_output
        assert "跨事项的保留资料" not in json.dumps(messages, ensure_ascii=False)
        corrected_output = json.dumps(messages[2], ensure_ascii=False)
        assert "方案一 120 元" in corrected_output
