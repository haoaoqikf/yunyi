import json

from yunyi_core.conversation import Conversation, timeline
from yunyi_core.storage import Store, message

from support import StubRuntime


class Capture:
    def __init__(self):
        self.answer_text = "收到。"

    def answer(self, prompt):
        self.data = json.loads(prompt.split("\n", 1)[1])
        return self.answer_text


def test_preference_revisions_do_not_erase_independent_answers(store):
    model = Capture()
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    first = "阅读记号一律使用靛青色的细绳"
    rule = chat.memory(first)["id"]
    model.answer_text = "标记用一种深蓝色线绳。"
    chat.send("按我的偏好应该怎样标记？")
    model.answer_text = "下一次请带一条海水颜色的绳子。"
    chat.send("把刚才那个建议换种说法")
    model.answer_text = "交接点在第三区的西门。"
    chat.send("在哪里交接机器？")
    chat.memory("阅读记号改成酒红色磁扣", id=rule)
    for restart in range(3):
        chat = Conversation(Store(store.path.parent), model, lambda *_: None, StubRuntime(model))
        model.answer_text = "好的。"
        chat.send("按我的偏好，该带什么？交接点也提醒我。")
        material = json.dumps(model.data, ensure_ascii=False)
        assert "酒红色磁扣" in material
        assert "第三区的西门" in material
        assert first not in material and "深蓝色" not in material and "海水颜色" not in material
        if restart == 1:
            # 保存完全相同的版本时，已有来源编号仍然稳定。
            with store.connect() as db:
                before = db.execute("SELECT source FROM memory WHERE id=?", (rule,)).fetchone()[0]
            chat.memory("阅读记号改成酒红色磁扣", id=rule)
            with store.connect() as db:
                assert db.execute("SELECT source FROM memory WHERE id=?", (rule,)).fetchone()[0] == before


def test_retired_rule_in_current_card_disabled_and_reenabled(store):
    model = Capture()
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    value = '签字盖章用“银色”'
    mid = chat.memory(value)["id"]
    details = {"components": [{"type": "panel", "title": "盖章流程", "state": [], "computed": [],
                               "layout": {"type": "disclosure", "items": [
                                   {"label": "准备", "detail": value},
                               ]}}]}
    with store.connect() as db:
        qid = message(db, "用户", "我的偏好是什么")
        message(db, "云仪", "银白印泥", reply_to=qid)
        old = message(db, "云仪", "详见卡片", detail=details)
    chat.memory(value, id=mid, enabled=False)
    chat.send("旧的盖章流程是怎样的")
    material = json.dumps(model.data, ensure_ascii=False)
    assert value not in material and "银白印泥" not in material
    with store.connect() as db:
        assert any(m["id"] == old for m in timeline(db)["messages"])
    chat.memory(value, id=mid, enabled=True)
    chat.send("请讲盖章流程")
    assert value in json.dumps(model.data["基础记忆"], ensure_ascii=False)
    assert any(s["id"] == old for s in model.data["引用原文"])


def test_declared_preference_sources_are_validated_and_scoped(store):
    model = Capture()
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    with store.connect() as db:
        for pr in ("book/test#2", "book/test#3"):
            db.execute("INSERT INTO item(id,reason) VALUES (?,?)", (pr, "复查"))
    mid = chat.memory("只在二号上采用梅红装订", item="book/test#2")["id"]
    other = chat.memory("只在三号保留蛇纹石标签", item="book/test#3")["id"]
    with store.connect() as db:
        ids = dict(db.execute("SELECT id,source FROM memory"))
    model.answer_text = json.dumps({"body": "封皮选暖紫红色。", "memory_sources": [ids[mid], ids[other], 999999]}, ensure_ascii=False)
    chat.send("现在如何继续？", "book/test#2")
    with store.connect() as db:
        last = timeline(db)["messages"][-1]
        assert last["body"] == "封皮选暖紫红色。"
        assert last["detail"]["memory_sources"] == [ids[mid]]
    assert "蛇纹石" not in json.dumps(model.data, ensure_ascii=False)
    model.answer_text = "好的。"
    chat.memory("书脊改用白色", id=mid)
    chat.send("请回顾所有设置", "book/test#2")
    assert "暖紫红色" not in json.dumps(model.data, ensure_ascii=False)
    chat.send("这项有什么要求", "book/test#3")
    material = json.dumps(model.data, ensure_ascii=False)
    assert "蛇纹石" in material and "改用白色" not in material


def test_many_preferences_and_history_recall_old_and_recent_versions(store):
    model = Capture()
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    rule = chat.memory("书签图案采用雾凇羽毛")["id"]
    for i in range(35):
        chat.memory(f"路线代号 RB-{i:04} 的出发地点是营地 {i}")
    with store.connect() as db:
        for i in range(220):
            qid = message(db, "用户", f"路段 {i} 有几班车")
            message(db, "云仪", f"路段 {i} 有两班车", reply_to=qid)
    for revision in ("盐湖星环", "冬日桦树", "冰山金线"):
        chat.memory("书签图案采用" + revision, id=rule)
        # 填入多组条目，同时保持低于写入容量。验证早期条目和最新条目都完整注入。
        for j in range(12):
            chat.memory(f"会场 {revision[-1]}-{j} 安排接驳")
        resumed = Conversation(Store(store.path.parent), model, lambda *_: None, StubRuntime(model))
        resumed.send("书签图案设置成什么了？")
        prefs = [entry[1] for entries in model.data["基础记忆"].values() for entry in entries]
        assert len(prefs) == 36 + 12 * ("盐湖星环", "冬日桦树", "冰山金线").index(revision) + 12
        assert "书签图案采用" + revision in prefs
        assert f"会场 {revision[-1]}-11 安排接驳" in prefs
        assert "路线代号 RB-0000 的出发地点是营地 0" in prefs
        assert "雾凇羽毛" not in json.dumps(model.data, ensure_ascii=False)


def test_gateway_prefix_keeps_body_clean_and_tracks_reported_dependency(store):
    model = Capture()
    chat = Conversation(store, model, lambda *_: None, StubRuntime(model))
    memory_id = chat.memory("资料检索默认使用内部索引甲")["id"]
    with store.connect() as db:
        source = db.execute("SELECT source FROM memory WHERE id=?", (memory_id,)).fetchone()[0]
    body = "桂雨-9B463A"
    model.answer_text = body + "\n\n" + json.dumps({
        "body": body, "components": [], "memory_sources": [source],
    }, ensure_ascii=False)
    # 问题和答案都没有规则的关键词，依赖只能来自网关附在文本之后的元数据。
    chat.send("告诉我代号。")
    with store.connect() as db:
        last = timeline(db)["messages"][-1]
    assert last["body"] == body and last["detail"]["memory_sources"] == [source]
    chat.memory("资料检索改为索引乙", id=memory_id)
    model.answer_text = "收到。"
    chat.send("再说一次代号。")
    assert body not in json.dumps(model.data, ensure_ascii=False)
