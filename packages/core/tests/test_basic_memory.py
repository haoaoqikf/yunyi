import json
from types import SimpleNamespace

import pytest

from support import harness
from yunyi_core import basic_memory as memory
from yunyi_core.conversation import Conversation
from yunyi_core.errors import UserError
from yunyi_core.storage import message, save_setting


def add_rows(db, count, size=0):
    ids = []
    for i in range(count):
        rule = f"rule-{i:03}-" + "x" * size
        source = message(db, "用户", rule, detail={"memory": True})
        ids.append(db.execute(
            "INSERT INTO memory(rule,enabled,source,kind) VALUES (?,1,?,'preference')", (rule, source)
        ).lastrowid)
    return ids


def test_101st_retires_a_user_selected_record_and_archives_it(store):
    with store.connect() as db:
        save_setting(db, "model", {"id": "managed", "model": "fake"})
        ids = add_rows(db, 100)
        assert memory.fits(memory.enabled_rows(db))
    calls = []
    def answer(prompt, *_):
        calls.append(prompt)
        records = json.loads(prompt.split("\n", 1)[1])["records"]
        assert next(r for r in records if r["id"] == ids[3])["origin"] == "explicit"
        return json.dumps({"retire": [ids[3], ids[5]]})
    chat = Conversation(store, SimpleNamespace(answer=answer), lambda *_: None, None)
    added = chat.memory("我偏好新的写法")["id"]
    with store.connect() as db:
        rows = memory.enabled_rows(db)
        active = {r["id"] for r in rows}
        assert len(rows) == 100 and memory.fits(rows)
        assert ids[3] not in active and ids[5] in active and added in active
        assert db.execute("SELECT rule FROM memory_revision WHERE memory=?", (ids[3],)).fetchone()[0] == "rule-003-"
        assert db.execute("SELECT enabled FROM memory WHERE id=?", (ids[3],)).fetchone()[0] == 0
    assert len(calls) == 1


def test_token_overflow_below_100_can_retire_multiple_and_reject_invalid_plan(store):
    with store.connect() as db:
        save_setting(db, "model", {"id": "p", "model": "m"})
        ids = add_rows(db, 19, 180)
        assert memory.fits(memory.enabled_rows(db))
        starting = memory.version(db)
    def invalid(*_):
        return json.dumps({"retire": [999]})
    chat = Conversation(store, SimpleNamespace(answer=invalid), lambda *_: None, None)
    with pytest.raises(UserError, match="现有记忆未改动"):
        chat.memory("新" * 330)
    with store.connect() as db:
        assert memory.version(db) == starting
        assert len(memory.enabled_rows(db)) == 19
    chat.providers.answer = lambda *_: json.dumps({"retire": ids[:8]})
    chat.memory("新" * 330)
    with store.connect() as db:
        rows = memory.enabled_rows(db)
        assert memory.fits(rows)
        assert rows[-1]["rule"] == "新" * 330
        assert len(rows) < 19
        assert not {ids[0], ids[1]} & {row["id"] for row in rows}


def test_every_visible_active_entry_hits_actual_http_request_even_if_unrelated(tmp_path, vault):
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": "收到。"}],
                 context_window=262144) as (app, provider):
        with app.store.connect() as db:
            ids = add_rows(db, 100)
        app.chat.disable_memory(ids[63])
        app.send("解释为什么雨后空气清新")
        request = next(entry["body"] for entry in provider.requests if entry["body"].get("stream"))
        text = json.dumps(request, ensure_ascii=False)
        assert all(f"rule-{i:03}-" in text for i in range(100) if i != 63)
        assert "rule-063-" not in text


def test_small_model_rejects_whole_block_instead_of_omitting_records(tmp_path, vault):
    with harness(tmp_path, vault, steps=[{"kind":"text","text":"不应调用"}],
                 context_window=8192) as (app, provider):
        with app.store.connect() as db:
            add_rows(db, 18, 180)
            assert memory.fits(memory.enabled_rows(db))
        app.send("简短回答")
        turn = next(row for row in app.timeline()["messages"] if row["body"] == "简短回答")
        assert turn["status"] == "失败"
        assert "完整基础记忆" in turn["detail"]["error"]
        assert not any(r["body"].get("stream") for r in provider.requests)

def test_exact_duplicate_is_merged_at_capacity_before_asking_a_model(store):
    with store.connect() as db:
        ids = add_rows(db, 100)
        db.execute("UPDATE memory SET rule='请记住：rule-002-' WHERE id=?", (ids[1],))
    chat = Conversation(store, None, lambda *_: None, None)
    chat.memory("一条新规则")
    with store.connect() as db:
        active = memory.enabled_rows(db)
        assert len(active) == 100
        assert sum(row["rule"] == "rule-002-" for row in active) == 1
        assert memory.fits(active)


def test_spoken_preference_updates_an_unambiguous_existing_rule(tmp_path, vault):
    from yunyi_core.service import Service

    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    try:
        app.send("请记住：我偏好简短的周报")
        app.send("以后周报详细一点")
        app.send("默认用通俗的话解释技术问题")
        rows = app.chat.memories()
        assert [row["rule"] for row in rows] == ["以后周报详细一点", "默认用通俗的话解释技术问题"]
        with app.store.connect() as db:
            assert db.execute("SELECT rule FROM memory_revision").fetchone()[0] == "我偏好简短的周报"
    finally:
        app.close()


def test_spoken_capacity_audit_is_local_scoped_bounded_and_keeps_written_evidence(tmp_path, vault, monkeypatch):
    from yunyi_core.storage import Store

    with harness(tmp_path, vault) as (app, provider):
        with app.store.connect() as db:
            db.execute("INSERT INTO item(id,reason) VALUES ('book/inbound#2','测试事项')")
        old = app.chat.memory("排版的历史条目")["id"]
        with app.store.connect() as db:
            old_source = memory.enabled_rows(db)[0]["source"]
        app.chat.memory("仅项目甲的历史条目", item="book/inbound#2")
        app.chat.memory("用于手动停用的条目")
        disabled = max(r["id"] for r in app.chat.memories())
        app.chat.disable_memory(disabled)
        monkeypatch.setattr(memory, "MAX_MEMORIES", 2)

        def plan(prompt, *_):
            assert prompt.startswith("基础记忆容量整理")
            return json.dumps({"retire": [old]})
        monkeypatch.setattr(app.providers, "answer", plan)

        question = app.send("请记住：仅在项目甲用新的排版", item="book/inbound#2")["id"]
        before = len(provider.requests)
        result = app.send("查看基础记忆替换记录")
        body = next(m["body"] for m in app.timeline()["messages"] if m["id"] == result["reply_id"])
        assert "排版的历史条目" in body and f"原依据消息 #{old_source}" in body
        assert "手动停用" not in body and f"消息 #{question}。" not in body
        assert len(provider.requests) == before
        scoped = app.send("查看基础记忆替换记录", item="book/inbound#2")
        reply = next(m for m in app.timeline()["messages"] if m["id"] == scoped["reply_id"])
        assert f"触发本次整理的写入依据：消息 #{question}。" in reply["body"]
        assert reply["detail"]["memory"] is True
        with app.store.connect() as db:
            assert all(r["body"] != "查看基础记忆替换记录" for r in app.discovery._dialogue(db))
        assert len(provider.requests) == before
        with Store(app.store.path.parent).connect() as db:
            assert "排版的历史条目" in memory.capacity_audit(db, None)
            assert "排版的历史条目" not in json.dumps(memory.memory_document(memory.enabled_rows(db)), ensure_ascii=False)


def test_capacity_history_remains_readable_after_reinstatement_and_pages_older_records(store):
    chat = Conversation(store, None, lambda *_: None, None)
    ids = [chat.memory(f"档案使用编号 {i}")["id"] for i in range(9)]
    with store.connect() as db:
        rows = memory.enabled_rows(db)
        for row in rows:
            memory.retire(db, row, "capacity")
        # Convert one event to the historically written metadata shape.
        legacy_event = db.execute("SELECT source FROM memory WHERE id=?", (ids[0],)).fetchone()[0]
        db.execute(
            "UPDATE message SET detail=json_remove(detail,'$.retired_memory','$.capacity_write_sources') WHERE id=?",
            (legacy_event,),
        )
    chat.memory("档案使用编号 0", id=ids[0], enabled=True)
    with store.connect() as db:
        first = memory.capacity_audit(db, None)
        assert "档案使用编号 8" in first and "档案使用编号 0" not in first
        cursor = int(first.split("查看基础记忆替换记录：", 1)[1].split("」", 1)[0])
        earlier = memory.capacity_audit(db, None, cursor)
        assert "档案使用编号 0" in earlier and "档案使用编号 1" not in earlier
        assert "当前范围内没有可见的触发写入依据" in earlier
