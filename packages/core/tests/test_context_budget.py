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
