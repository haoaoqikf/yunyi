import pytest

from yunyi_core.context_budget import ContextBudget, estimate_tokens


@pytest.mark.parametrize(
    ("window", "expected"),
    [(8192, (4096, 819, 3277)), (262144, (52428, 26214, 183502)),
     (1048576, (209715, 104857, 734004))],
)
def test_context_budget(window, expected):
    budget = ContextBudget(window)
    assert (budget.output, budget.tools, budget.input) == expected
    assert budget.memory == min(4000, budget.input // 10)


def test_default_window_and_utf8_estimate():
    assert ContextBudget().window == 262144
    assert estimate_tokens("A云") == 4


def test_pre_release_store_rejects_old_model_shape_without_removing_data(store):
    from yunyi_core.errors import UserError
    from yunyi_core.storage import Store

    with store.connect() as db:
        db.execute("INSERT INTO provider VALUES ('old','old','openai','https://example.org',?)",
                   ('["model"]',))
        db.execute("DROP TABLE conversation_checkpoint")
    with pytest.raises(UserError, match="新的数据目录"):
        Store(store.path.parent)
    with store.connect() as db:
        assert db.execute("SELECT models FROM provider WHERE id='old'").fetchone()[0] == '["model"]'


def test_checkpoint_versions_and_invalidated_source(store):
    from yunyi_core import checkpoints
    from yunyi_core.storage import message

    with store.connect() as db:
        first = message(db, "用户", "先检查结果")
        parent, batch = checkpoints.next_batch(db, None, first + 1, 4096)
        assert parent is None
        assert not checkpoints.save(db, None, parent, batch,
                                    {"summary": "旧事", "sources": [999]}, "p", "m", {})
        assert checkpoints.save(db, None, parent, batch,
                                {"summary": "旧事", "sources": [first]}, "p", "m", {})
        second = message(db, "用户", "再核对条件")
        parent, batch = checkpoints.next_batch(db, None, second + 1, 4096)
        assert [r["id"] for r in batch] == [second]
        assert checkpoints.save(db, None, parent, batch,
                                {"summary": "新事", "sources": [second]}, "p", "m", {})
        head = checkpoints.latest(db, None, second + 1)
        assert (head["first_message"], head["last_message"], head["parent"]) == (first, second, parent["id"])
        db.execute("UPDATE message SET detail=? WHERE id=?", ('{"memory_sources":[999]}', first))
        assert checkpoints.latest(db, None, second + 1) is None


def test_compaction_persists_usage_and_survives_bad_model_output(store):
    import json
    from types import SimpleNamespace

    from yunyi_core import checkpoints
    from yunyi_core.storage import message, save_setting

    with store.connect() as db:
        save_setting(db, "model", {"id": "provider", "model": "selected"})
        first = message(db, "用户", "原始条件" * 200)

    def answer(prompt, provider, model, *, usage):
        assert (provider, model) == ("provider", "selected")
        assert "原始条件" in prompt
        usage.update(input_tokens=100, output_tokens=30)
        return json.dumps({"summary": "保留条件", "sources": [first]})

    providers = SimpleNamespace(context_budget=lambda db: ContextBudget(8192), answer=answer)
    assert checkpoints.compact(store, providers, None, first + 1)
    with store.connect() as db:
        head = checkpoints.latest(db, None, first + 1)
        assert (head["input_tokens"], head["output_tokens"]) == (100, 30)
        second = message(db, "用户", "另一个问题")
    providers.answer = lambda *args, **kwargs: "无效输出"
    assert not checkpoints.compact(store, providers, None, second + 1, force=True)
    with store.connect() as db:
        assert checkpoints.latest(db, None, second + 1)["id"] == head["id"]


def test_memory_projection_prefers_matching_category_and_preserves_revision(store):
    import json

    from yunyi_core.memory_context import project_memory
    from yunyi_core.storage import message

    with store.connect() as db:
        first = message(db, "用户", "周报目标")
        latest = message(db, "用户", "更新目标")
        db.execute("INSERT INTO memory(rule,enabled,source,kind) VALUES ('周报目标',1,?,'goal')",
                   (first,))
        db.execute("UPDATE memory SET rule='周报简短',source=? WHERE source=?", (latest, first))
        document, chosen = project_memory(db, None, ["周报"], 68)
        assert document == {"goal": [{"rule": "周报简短", "source": latest}]}
        assert chosen[0]["source"] == latest
        assert estimate_tokens(json.dumps(document, ensure_ascii=False)) <= 68
        revision = db.execute("SELECT source,rule FROM memory_revision").fetchone()
        assert tuple(revision) == (first, "周报目标")
