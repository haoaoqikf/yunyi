import json

import pytest
from yunyi_core.conversation import Conversation, timeline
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
    chat.send("刚才那个在等什么")
    assert not model.calls
    model.fail = True
    mid = chat.send("PR #42 当时如何决定的")["id"]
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
        assert any("哪个 PR" in m["body"] for m in messages)
        assert sum(m["id"] == mid or m["reply_to"] == mid for m in messages) == 2
    with pytest.raises(UserError):
        chat.retry(mid)


def test_memory_correction_disable_and_chart(store):
    model = FakeModel()
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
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


def test_sidebar_reference_and_spoken_topic_changes_share_one_timeline(store):
    from yunyi_core.service import Service

    model = FakeModel()
    service = Service(store.path.parent, lambda *_: None, vault={})
    service.chat.runtime = StubRuntime(model)
    item = "demo/course#42"
    try:
        with store.connect() as db:
            db.execute("INSERT INTO item(id,reason) VALUES (?,?)", (item, "等待紫色签章"))
        send = service.handlers["chat.send"]
        spring = send("弹簧实验记录：蓝夹子，质量 0.5 kg。")["id"]
        send("它现在进展如何？", reference=item)
        assert "等待紫色签章" in model.calls[-1]
        circuit = send("电容充电的时间常数如何计算？", reference=item)["id"]
        assert "等待紫色签章" not in model.calls[-1]
        send("聊聊 #42 的审批")
        send("先放下 #42，换个话题，回到之前的弹簧实验。夹子是什么颜色？", reference=item)
        data = json.loads(model.calls[-1].split("\n", 1)[1])
        assert any(r["id"] == spring and "蓝夹子" in r["body"] for r in data["引用原文"])
        assert "等待紫色签章" not in model.calls[-1]
        send("说回 #42，谁在等审批？")
        assert "等待紫色签章" in model.calls[-1]
        messages = service.timeline()["messages"]
        assert [m["item"] for m in messages if m["role"] == "用户"] == [
            None, item, None, item, None, item,
        ]
        assert messages[0]["id"] == spring < circuit < messages[-1]["id"]
        with store.connect() as db:
            db.execute("INSERT INTO item(id,reason) VALUES ('demo/course#43','等待黄印')")
        send("这个 PR 在等什么？")
        assert "等待紫色签章" in model.calls[-1] and "等待黄印" not in model.calls[-1]
        send("评审结束了吗？", reference=item)
        assert "等待紫色签章" in model.calls[-1]
        for text in ("这个电容在 1 s 时的电压是多少？", "电容的充电状态如何判断？",
                     "已知电容 C=1 μF，它在 2 V 时的能量是多少？",
                     "请回到之前的弹簧实验。", "放下过去七天每天新增的 PR，换个话题，教我 RC 充电。"):
            send("说回 #42")
            send(text, reference=item)
            assert service.timeline()["messages"][-1]["item"] is None
            assert "等待紫色签章" not in model.calls[-1]
            assert "按本地日期汇总" not in json.loads(model.calls[-1].split("\n", 1)[1])
        send("请记住：讲课时用国际单位", reference=item)
        send("请记住：这个 PR 的意见按提交时间排列", reference=item)
        assert [m["item"] for m in service.timeline()["memories"]] == [None, item]
    finally:
        service.close()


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
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    chat.send("最近七天每天新增多少个待处理 PR")
    model_day = json.loads(model.calls[0].split("\n", 1)[1])["按本地日期汇总"]["days"][
        -1
    ]
    with store.connect() as db:
        local_day = timeline(db)["messages"][-1]["detail"]["chart"]["days"][-1]
    assert model_day["count"] == local_day["count"] == len(local_day["items"]) == 12
    assert len(model_day["items"]) == 8 and model_day["省略明细数"] == 4


def test_followup_uses_previous_cards_despite_unrelated_pr_notifications(store):
    model = FakeModel()
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    chat.send("你好")
    chat.send("我有哪些可行的安排？")
    with store.connect() as db:
        original = db.execute("SELECT MAX(id) FROM message").fetchone()[0]
        steps = {
            "type": "steps", "title": "阅读安排",
            "items": [{"label": "准备", "detail": "先读" * 400},
                      {"label": "复盘", "detail": "使用星轨便签记录"}],
        }
        table = {
            "type": "comparison", "title": "三个时间段", "columns": ["时段", "分钟"],
            "rows": [["晨读", "10"], ["午休", "2"], ["晚上", "30"]],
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


def test_chart_and_legacy_component_can_be_referenced_after_plain_reply(store):
    model = FakeModel()
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    with store.connect() as db:
        question = message(db, "用户", "之前的统计")
        message(db, "云仪", "已整理", reply_to=question, detail={
            "component": {"type": "steps", "title": "实施", "items": [
                {"label": "核实", "detail": "向负责人核实总数"}
            ]},
            "chart": {"type": "bar", "days": [
                {"date": "2026-12-01", "covered": True, "count": 1,
                 "items": [{"id": "demo/r#99", "url": "https://example.com"}]},
                {"date": "2026-12-02", "covered": True, "count": 0, "items": []},
                {"date": "2026-12-03", "covered": False, "count": None, "items": []},
            ]},
        })
    chat.send("好，谢谢")
    chat.send("前面那份统计有哪些日子没有采集记录")
    prompt = model.calls[-1]
    for value in ("向负责人核实总数", "2026-12-02 0", "2026-12-03 暂无数据", "demo/r#99"):
        assert value in prompt
