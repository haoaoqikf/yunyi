from types import SimpleNamespace

import pytest

from yunyi_core.agent.tools import register
from yunyi_core.errors import UserError
from yunyi_core.storage import message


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
             SimpleNamespace(store=store, item="o/r#1", question=question))
    assert [r["id"] for r in tools["search_history"]("共同条件")["历史资料"]] == [current, public]
    assert tools["read_history"]([hidden, pending, 999])["不可读取"] == [hidden, pending, 999]
    assert tools["read_history"]([public])["历史资料"][0]["text"] == "共同条件"
    with pytest.raises(UserError):
        tools["search_history"]("共同条件", "o/r#2")
