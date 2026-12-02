import json
from types import SimpleNamespace

from yunyi_core import checkpoints
from yunyi_core.context_budget import ContextBudget, estimate_tokens
from yunyi_core.conversation import context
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
