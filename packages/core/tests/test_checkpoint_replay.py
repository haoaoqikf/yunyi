import json
from threading import Event
from types import SimpleNamespace

from yunyi_core import checkpoints
from yunyi_core.context_budget import ContextBudget, estimate_tokens
from yunyi_core.conversation_context import context
from yunyi_core.storage import Store, message, save_setting


def test_checkpoint_replay_preserves_old_evidence_and_current_item_state(store):
    def answer(prompt, provider, model, *, usage):
        assert estimate_tokens(prompt) <= ContextBudget(8192).input
        payload = json.loads(prompt.split("\n", 1)[1])
        sources = [row["id"] for row in payload["messages"]]
        usage.update(input_tokens=100, output_tokens=20)
        return json.dumps({"summary": "旧进度：等待", "sources": sources[-2:]})

    providers = SimpleNamespace(context_budget=lambda db: ContextBudget(8192), answer=answer)
    scope = "o/r#42"
    with store.connect() as db:
        db.execute("INSERT INTO item(id,reason,state) VALUES (?, '评审', '等待')", (scope,))
        save_setting(db, "model", {"id": "anthropic", "model": "first"})
        for index in range(205):
            topic = "交接编号代号" if index in (0, 140) else f"其他主题 {index}"
            question = message(db, "用户", topic + "条件" * 15, scope)
            reply = "原值甲" if index == 0 else "改为乙" if index == 140 else "普通回应" * 8
            last = message(db, "云仪", reply, scope, reply_to=question)

    assert checkpoints.compact(store, providers, scope, last + 1)
    reopened = Store(store.path.parent)
    with reopened.connect() as db:
        parent = checkpoints.latest(db, scope, last + 1)
        save_setting(db, "model", {"id": "openai", "model": "second"})
        db.execute("UPDATE item SET state='已完成' WHERE id=?", (scope,))
    assert checkpoints.compact(reopened, providers, scope, last + 1)
    with reopened.connect() as db:
        child = checkpoints.latest(db, scope, last + 1)
        assert (child["parent"], child["provider"], child["model"]) == (parent["id"], "openai", "second")
        assert db.execute("SELECT COUNT(*) FROM message").fetchone()[0] == 410
        facts, history = context(db, scope, last + 1, "交接编号代号最初是什么，后来改成什么？")
        assert any(fact.get("state") == "已完成" for fact in facts)
        assert any("原值甲" in row["body"] for row in history)
        assert any("改为乙" in row["body"] for row in history)


def test_interrupted_checkpoint_does_not_advance_and_restarts(store):
    stopping = Event()
    with store.connect() as db:
        save_setting(db, "model", {"id": "p", "model": "m"})
        mid = message(db, "用户", "会话内容" * 400)
        reply = message(db, "云仪", "继续整理。", reply_to=mid)

    def interrupted(*args, **kwargs):
        stopping.set()
        return json.dumps({"summary": "会话内容", "sources": [mid]})

    provider = SimpleNamespace(context_budget=lambda db: ContextBudget(8192), answer=interrupted)
    assert not checkpoints.compact(store, provider, None, reply + 1, stopping=stopping)
    assert stopping.is_set()
    reopened = Store(store.path.parent)
    with reopened.connect() as db:
        assert checkpoints.latest(db, None, reply + 1) is None
    assert checkpoints.compact(reopened, provider, None, reply + 1)


def test_compaction_does_not_publish_a_checkpoint_after_its_source_is_retired(
    tmp_path, vault, monkeypatch,
):
    from fixtures.fake_provider import FakeProvider
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    observed = []

    def answer(request):
        prompt = next(row["content"] for row in request["messages"] if row["role"] == "user")
        payload = json.loads(prompt.split("\n", 1)[1])
        ids = [row["id"] for row in payload["messages"]]
        observed.append(ids)
        if len(observed) == 2:
            app.handlers["memory.save"](rule="收纳盒改用数字标签", id=memory_id)
        return {"kind": "text", "text": json.dumps({"summary": "工作已记录", "sources": [ids[-1]]})}

    with FakeProvider("openai", [answer] * 3) as model:
        app = Service(tmp_path / "history", lambda *_: None, vault, defer_polling=True)
        app.discovery.changed = lambda: None
        try:
            store, providers = app.store, app.providers
            app.handlers["provider.save"](
                config={"name": "回环", "api": "openai", "base_url": model.base_url,
                        "models": [{"id": "fake", "context_window": 8192}]},
                key="fixture-key", active_model="fake",
            )
            memory_id = app.handlers["memory.save"](rule="收纳盒改用颜色标签")["id"]
            with store.connect() as db:
                question = message(db, "用户", "阶段记录" * 320)
                first = message(db, "云仪", "阶段任务已完成", reply_to=question)
                source = db.execute("SELECT source FROM memory WHERE id=?", (memory_id,)).fetchone()[0]

            assert checkpoints.compact(store, providers, None, first + 1)
            with store.connect() as db:
                old = checkpoints.latest(db, None, first + 1)
                second = message(db, "用户", "新阶段" * 420)
                retired = message(db, "云仪", "以前用的标签", reply_to=second,
                                  detail={"memory_sources": [source]})

            assert not checkpoints.compact(store, providers, None, retired + 1)
            assert retired in observed[1]
            with store.connect() as db:
                assert checkpoints.latest(db, None, retired + 1)["id"] == old["id"]
                assert db.execute("SELECT COUNT(*) FROM conversation_checkpoint").fetchone()[0] == 1

            assert checkpoints.compact(store, providers, None, retired + 1)
            assert len(observed) == 3 and retired not in observed[2]
            with store.connect() as db:
                latest = checkpoints.latest(db, None, retired + 1)
                assert (latest["parent"], latest["last_message"]) == (old["id"], second)
        finally:
            app.close()
