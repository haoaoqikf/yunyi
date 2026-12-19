import json

import pytest
from types import SimpleNamespace
from threading import Event

from yunyi_core import basic_memory as memory
from yunyi_core.memory_learning import CURSOR, learn
from yunyi_core.storage import Store, message, save_setting, setting


def batch(store, texts, *, idle=False):
    with store.connect() as db:
        save_setting(db, "model", {"id": "p", "model": "m"})
        out = []
        for text in texts:
            id = message(db, "用户", text)
            reply = message(db, "云仪", "收到", reply_to=id)
            if idle:
                db.execute("UPDATE message SET created=datetime('now','-3 minutes') WHERE id=?", (reply,))
            out.append(id)
        return out


def proposal(rule, evidence, **extra):
    return {"kind": "preference", "rule": rule, "target": None,
            "evidence": [{"id": id, "quote": text} for id, text in evidence],
            "sensitive": False, "inferred": False, "conflict": False, **extra}


def test_semantic_repeat_uses_two_quotes_and_keeps_secrets_on_device(store):
    words = ["以后周报先讲结论", "每周汇报把结论放前面", "我对青霉素过敏", "我的密码：abcdef"] + ["普通问题"] * 4
    ids = batch(store, words)
    def answer(prompt, *_):
        assert "收到" not in prompt
        assert "青霉素" not in prompt and "abcdef" not in prompt
        return json.dumps([
            proposal("周报先写结论", zip(ids[:2], words[:2])),
            proposal("不存在的依据", [(ids[0], "以后周报先讲结论"), (999, "虚构的原话")]),
            proposal("依据原话被改写", [(ids[0], "以后周报先讲结论"), (ids[1], "说过这个词吗")]),
            proposal("临时猜测", zip(ids[4:6], words[4:6]), inferred=True),
            proposal("某种冲突", zip(ids[6:], words[6:]), conflict=True),
        ])
    events = []
    assert learn(store, SimpleNamespace(answer=answer), lambda *args: events.append(args))
    assert not learn(store, SimpleNamespace(answer=answer), lambda *_: None)
    with store.connect() as db:
        assert setting(db, CURSOR) == ids[-1] + 1
        row = memory.enabled_rows(db)
        assert [(r["rule"], r["origin"]) for r in row] == [("周报先写结论", "automatic")]
        assert json.loads(db.execute("SELECT evidence FROM memory_candidate").fetchone()[0]) == ids[:2]
    assert events == [("timeline", {})]


def test_idle_and_previous_batch_are_used_only_with_new_evidence(store):
    words = ["默认中文回答", "只是问一个东西"]
    ids = batch(store, words, idle=True)
    assert learn(store, SimpleNamespace(answer=lambda *_: "[]"), lambda *_: None)
    with store.connect() as db:
        assert setting(db, CURSOR) == ids[-1] + 1
    new = batch(store, ["请一直用中文答复我"], idle=True)
    def answer(prompt, *_):
        assert words[0] in prompt and "请一直用中文答复我" in prompt
        return json.dumps([proposal("默认用中文", [(ids[0], words[0]), (new[0], "请一直用中文答复我")])])
    assert learn(store, SimpleNamespace(answer=answer), lambda *_: None)
    with store.connect() as db:
        assert memory.enabled_rows(db)[0]["rule"] == "默认用中文"


def test_failure_and_shutdown_do_not_advance_or_duplicate_after_restart(store):
    ids = batch(store, [f"第 {index} 个问题" for index in range(8)])
    calls, stopping = [], Event()
    def answer(prompt, *_):
        calls.append(prompt)
        if len(calls) == 1:
            raise TimeoutError
        if len(calls) == 2:
            stopping.set()
        return "[]"
    providers = SimpleNamespace(answer=answer)
    assert not learn(store, providers, lambda *_: None)
    assert not learn(store, providers, lambda *_: None, stopping=stopping)
    reopened = Store(store.path.parent)
    with reopened.connect() as db:
        assert setting(db, CURSOR, 0) == 0
    assert learn(reopened, providers, lambda *_: None)
    assert calls[0] == calls[1] == calls[2]
    with reopened.connect() as db:
        assert setting(db, CURSOR) == ids[-1] + 1


@pytest.mark.parametrize("status", ["发送中", "等待授权", "失败"])
def test_completed_shorter_parallel_turn_does_not_hide_earlier_evidence(store, status):
    earlier = "我一直希望周报先给结论"
    newer = "每次周报都先给结论"
    with store.connect() as db:
        pending = message(db, "用户", earlier, status=status)
    recent = batch(store, [newer] + ["普通问题"] * 7)
    seen = []

    def answer(prompt, *_):
        data = json.loads(prompt.split("\n", 1)[1])
        seen.append(data)
        if len(seen) == 1:
            assert earlier not in prompt
            return "[]"
        return json.dumps([proposal("周报先给结论", [(pending, earlier), (recent[0], newer)])])

    providers = SimpleNamespace(answer=answer)
    assert learn(store, providers, lambda *_: None)
    with store.connect() as db:
        first_cursor = setting(db, CURSOR)
        db.execute("UPDATE message SET status='完成' WHERE id=?", (pending,))
        reply = message(db, "云仪", "甲已完成", reply_to=pending)
        db.execute("UPDATE message SET created=datetime('now','-3 minutes') WHERE id=?", (reply,))
    assert learn(store, providers, lambda *_: None)
    assert len(seen) == 2 and seen[-1]["new_turn_ids"] == [pending]
    assert [row["id"] for row in seen[-1]["turns"]] == sorted(row["id"] for row in seen[-1]["turns"])
    with store.connect() as db:
        assert setting(db, CURSOR) == reply > first_cursor
        rows = memory.enabled_rows(db)
        assert [(row["rule"], row["source"]) for row in rows] == [("周报先给结论", pending)]
    assert not learn(store, providers, lambda *_: None)


def test_late_background_result_does_not_overwrite_manual_change(store):
    from yunyi_core.conversation import Conversation
    chat = Conversation(store, None, lambda *_: None, None)
    id = chat.memory("周报列数据")["id"]
    words = ["周报都写得非常详细", "每周汇报固定写详细"] + ["普通"] * 6
    refs = batch(store, words)
    def answer(*_):
        chat.revise_memory(id, "周报一页以内")
        return json.dumps([proposal("周报写详细", zip(refs[:2], words[:2]))])
    assert not learn(store, SimpleNamespace(answer=answer), lambda *_: None)
    with store.connect() as db:
        assert setting(db, CURSOR, 0) == 0
        assert [row["rule"] for row in memory.enabled_rows(db)] == ["周报一页以内"]


def test_retired_rule_does_not_reactivate_after_restart(store):
    from yunyi_core.conversation import Conversation
    chat = Conversation(store, None, lambda *_: None, None)
    original = chat.memory("周报先写结论")["id"]
    chat.disable_memory(original)
    texts = ["周报先写结论", "每次周报先列结论"] + ["普通"] * 6
    refs = batch(store, texts)
    out = json.dumps([proposal("周报先写结论", zip(refs[:2], texts[:2]))])
    reopened = Store(store.path.parent)
    assert learn(reopened, SimpleNamespace(answer=lambda *_: out), lambda *_: None)
    with reopened.connect() as db:
        assert not memory.enabled_rows(db)


def test_legacy_cursor_picks_up_late_reply_without_overwriting_newer_memory(store):
    earlier = "周报先写过程"
    newer = "从今往后周报先写结论"
    with store.connect() as db:
        old_question = message(db, "用户", earlier, status="等待授权")
    current_questions = batch(store, [newer, "汇报时请先讲结论"] + ["普通问题"] * 6)
    response = [proposal("周报先给结论", [(current_questions[0], newer),
                                       (current_questions[1], "汇报时请先讲结论")])]
    providers = SimpleNamespace(answer=lambda *_: json.dumps(response))
    assert learn(store, providers, lambda *_: None)
    with store.connect() as db:
        existing = dict(memory.enabled_rows(db)[0])
        # Legacy installs persisted the last processed *question* ID.
        save_setting(db, CURSOR, current_questions[-1])
        db.execute("UPDATE message SET status='完成' WHERE id=?", (old_question,))
        answer = message(db, "云仪", "迟到的回复", reply_to=old_question)
        db.execute("UPDATE message SET created=datetime('now','-3 minutes') WHERE id=?", (answer,))
    response[:] = [proposal("周报改为先写过程", [(old_question, earlier),
                                                (current_questions[0], newer)],
                            target=existing["id"])]
    assert learn(Store(store.path.parent), providers, lambda *_: None)
    with store.connect() as db:
        assert setting(db, CURSOR) == answer
        assert [dict(row) for row in memory.enabled_rows(db)] == [existing]
