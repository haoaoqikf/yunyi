import json

import pytest
from yunyi_core.conversation import Conversation
from yunyi_core.timeline import timeline
from yunyi_core.errors import UserError
from yunyi_core.replies import PRESENTATION
from yunyi_core.storage import Store, message

from support import StubRuntime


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
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    model.fail = True
    mid = chat.send("当时如何决定的", item="o/r#42")["id"]
    second = FakeModel()
    chat = Conversation(Store(store.path.parent), second, lambda *_: None, StubRuntime(second))
    chat.retry(mid)
    assert (
        len(second.calls) == 1
        and "先等设计评审" in second.calls[0]
        and "私有事实" not in second.calls[0]
    )
    # 组件契约是固定开销，随登记表演进；这里约束的是随对话增长的历史部分。
    assert len(second.calls[0]) - len(PRESENTATION) < 7200
    with store.connect() as db:
        messages = timeline(db)["messages"]
        assert source in messages[-1]["detail"]["sources"]
        assert sum(m["id"] == mid or m["reply_to"] == mid for m in messages) == 2
    with pytest.raises(UserError):
        chat.retry(mid)


def test_memory_correction_disable_in_scoped_conversation(store):
    model = FakeModel()
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    with store.connect() as db:
        db.execute("INSERT INTO item(id,reason) VALUES ('o/r#42','等待')")
    rule = chat.memory("旧偏好", "o/r#42")["id"]
    chat.send("事项进展", item="o/r#42")
    assert "旧偏好" in model.calls[-1]
    chat.memory("新偏好", id=rule)
    chat.send("事项进展", item="o/r#42")
    assert "新偏好" in model.calls[-1] and "旧偏好" not in model.calls[-1]
    chat.memory("新偏好", id=rule, enabled=False)
    chat.send("事项进展", item="o/r#42")
    assert "新偏好" not in model.calls[-1]


def test_followup_uses_previous_cards_despite_unrelated_pr_notifications(store):
    model = FakeModel()
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    chat.send("你好")
    chat.send("我有哪些可行的安排？")
    with store.connect() as db:
        original = db.execute("SELECT MAX(id) FROM message").fetchone()[0]
        steps = {
            "type": "panel", "title": "阅读安排", "state": [], "computed": [],
            "layout": {"type": "disclosure", "items": [
                {"label": "准备", "detail": "先读" * 400},
                {"label": "复盘", "detail": "使用星轨便签记录"},
            ]},
        }
        table = {
            "type": "panel", "title": "三个时间段", "state": [], "computed": [],
            "layout": {"type": "table", "columns": ["时段", "分钟"],
                       "rows": [["晨读", "10"], ["午休", "2"], ["晚上", "30"]]},
        }
        db.execute(
            "UPDATE message SET body=?,detail=? WHERE id=?",
            ("一段很长的建议" * 90, json.dumps({"components": [steps, table]}, ensure_ascii=False), original),
        )
        for item in ("o/r#42", "o/r#43"):
            db.execute("INSERT INTO item(id,reason) VALUES (?,?)", (item, "私有仓库事项"))
            message(db, "云仪", "后台状态变化", item)

    chat.send("刚才的时间段里哪个最短？")
    prompt = model.calls[-1]
    for value in ("阅读安排", "复盘", "使用星轨便签记录", "三个时间段", "午休", "2", "30"):
        assert value in prompt
    assert "私有仓库事项" not in prompt and "后台状态变化" not in prompt
    with store.connect() as db:
        assert timeline(db)["messages"][-1]["item"] is None

    # 中间插入普通问答，使原卡片离开近期八条；重启后仍能由卡内词定位。
    for i in range(5):
        chat.send(f"今天想聊话题 {i}")
    resumed = Conversation(Store(store.path.parent), model, lambda *_: None, StubRuntime(model))
    resumed.send("星轨便签用来做什么")
    sources = json.loads(model.calls[-1].split("\n", 1)[1])["引用原文"]
    assert any(s["id"] == original and "使用星轨便签记录" in s["body"] for s in sources)


def test_chart_and_current_component_can_be_referenced_after_plain_reply(tmp_path, vault, monkeypatch):
    from fixtures.fake_provider import FakeProvider
    from yunyi_core.components import normalized_component
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    chart = normalized_component({"type": "panel", "title": "采集统计", "layout": {
        "type": "chart", "kind": "line", "title": "采集统计",
        "x": {"label": "日期"}, "y": {"label": "采集次数", "unit": "项"},
        "categories": ["2026-12-01", "2026-12-02", "2026-12-03"],
        "series": [{"label": "来源甲", "values": [1, 0, None]}, {"label": "来源乙", "values": [4, None, 0]}],
    }})
    notes = normalized_component({"type": "panel", "title": "实施", "layout": {"type": "disclosure",
        "items": [{"label": "核实", "detail": "向负责人核实总数：demo/r#99"}]}})
    assert chart and notes
    steps = [{"kind": "text", "text": "收到。"}, {"kind": "text", "text": "已核对。"}]
    with FakeProvider("openai", steps) as provider:
        app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
        app.discovery.changed = lambda: None
        try:
            app.handlers["provider.save"](
                config={"name": "回环", "api": "openai", "base_url": provider.base_url,
                        "models": [{"id": "fake"}]}, key="fixture-key", active_model="fake",
            )
            with app.store.connect() as db:
                question = message(db, "用户", "之前的采集统计")
                reply = message(db, "云仪", "已整理", reply_to=question, detail={"components": [chart, notes]})
            app.handlers["chat.send"](text="好，谢谢")
            app.handlers["chat.send"](text="前面那份采集统计有哪些日子没有采集记录？")
            prompts = [row["content"] for row in provider.requests[-1]["body"]["messages"] if row["role"] == "user"]
            data = json.loads(prompts[-1].rsplit("\n", 1)[-1])
            source = next(row["body"] for row in data["引用原文"] if row["id"] == reply)
            for expected in (
                "来源甲｜2026-12-02｜0", "来源乙｜2026-12-02｜暂无数据",
                "来源甲｜2026-12-03｜暂无数据", "来源乙｜2026-12-03｜0",
                "向负责人核实总数：demo/r#99",
            ):
                assert expected in source
        finally:
            app.close()
