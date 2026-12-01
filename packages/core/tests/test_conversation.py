import json

import pytest
from yunyi_core.conversation import Conversation, timeline
from yunyi_core.errors import UserError
from yunyi_core.storage import Store, message


class FakeModel:
    def __init__(self):
        self.fail = False
        self.calls = []

    def answer(self, prompt):
        self.calls.append(prompt)
        if self.fail:
            raise UserError("认证失败")
        return "来自所选模型的回答"


def test_restart_retry_switch_context_and_sources(store):
    model = FakeModel()
    with store.connect() as db:
        for n in [42, 43]:
            db.execute(
                "INSERT INTO item(id,reason) VALUES (?,?)", (f"o/r#{n}", f"等待 {n}")
            )
        source = message(db, "用户", "当时决定先等设计评审", "o/r#42")
        message(db, "用户", "另一个 PR 的私有事实", "o/r#43")
        for i in range(30):
            message(db, "用户", str(i) * 800, "o/r#42")
    chat = Conversation(store, model, lambda *_: None)
    chat.send("刚才那个在等什么")
    assert not model.calls
    model.fail = True
    mid = chat.send("PR #42 当时如何决定的")["id"]
    second = FakeModel()
    chat = Conversation(Store(store.path.parent), second, lambda *_: None)
    chat.retry(mid)
    assert (
        len(second.calls) == 1
        and "先等设计评审" in second.calls[0]
        and "私有事实" not in second.calls[0]
    )
    assert len(second.calls[0]) < 8000
    with store.connect() as db:
        messages = timeline(db)["messages"]
        assert source in messages[-1]["detail"]["sources"]
        assert any("哪个 PR" in m["body"] for m in messages)
        assert sum(m["id"] == mid or m["reply_to"] == mid for m in messages) == 2
    with pytest.raises(UserError):
        chat.retry(mid)


def test_memory_correction_disable_and_chart(store):
    model = FakeModel()
    chat = Conversation(store, model, lambda *_: None)
    with store.connect() as db:
        db.execute("INSERT INTO item(id,reason) VALUES ('o/r#42','等待')")
    rule = chat.memory("旧偏好", "o/r#42")["id"]
    chat.send("#42 的进展")
    assert "旧偏好" in model.calls[-1]
    chat.memory("新偏好", id=rule)
    chat.send("#42 的进展")
    assert "新偏好" in model.calls[-1] and "旧偏好" not in model.calls[-1]
    chat.memory("新偏好", id=rule, enabled=False)
    chat.send("#42 的进展")
    assert "新偏好" not in model.calls[-1]
    chat.send("最近七天每天新增多少个需要处理的 PR")
    with store.connect() as db:
        chart = timeline(db)["messages"][-1]["detail"]["chart"]
        assert chart == json.loads(model.calls[-1].split("\n", 1)[1])["按本地日期汇总"]


def test_chart_keeps_all_local_details_and_bounds_model_context(store):
    from datetime import datetime, timezone

    from tzlocal import get_localzone

    now = datetime.now(timezone.utc)
    at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    with store.connect() as db:
        db.execute(
            "INSERT INTO coverage VALUES (?)",
            (now.astimezone(get_localzone()).date().isoformat(),),
        )
        for number in range(12):
            item = f"o/r#{number + 1}"
            db.execute("INSERT INTO item(id,reason) VALUES (?,?)", (item, "审查"))
            db.execute(
                "INSERT INTO pr_event VALUES (?,?,?,?,?,?)",
                (item, item, at, "需要修改", "来源", 1),
            )
    model = FakeModel()
    chat = Conversation(store, model, lambda *_: None)
    chat.send("最近七天每天新增多少个待处理 PR")
    model_day = json.loads(model.calls[0].split("\n", 1)[1])["按本地日期汇总"]["days"][
        -1
    ]
    with store.connect() as db:
        local_day = timeline(db)["messages"][-1]["detail"]["chart"]["days"][-1]
    assert model_day["count"] == local_day["count"] == len(local_day["items"]) == 12
    assert len(model_day["items"]) == 8 and model_day["省略明细数"] == 4
