import json
from types import SimpleNamespace

from yunyi_core.memory_learning import CURSOR, learn
from yunyi_core.storage import message, save_setting, setting


def test_learning_publishes_repeat_and_keeps_sensitive_candidate_pending(store):
    with store.connect() as db:
        save_setting(db, "model", {"id": "p", "model": "m"})
        ids = []
        for text in ["我偏好简短的周报"] * 2 + ["我对青霉素过敏"] + ["普通问题"] * 5:
            ids.append(message(db, "用户", text))
            message(db, "云仪", "收到", reply_to=ids[-1])

    def answer(prompt, *_):
        assert "收到" not in prompt
        return json.dumps([
            dict(kind="preference", rule="我偏好简短的周报", sources=ids[:2],
                 sensitive=False, inferred=False, conflict=False),
            dict(kind="background", rule="青霉素过敏", sources=ids[2:3],
                 sensitive=True, inferred=False, conflict=False),
            dict(kind="goal", rule="无效来源", sources=[999],
                 sensitive=False, inferred=False, conflict=False),
        ])

    events = []
    provider = SimpleNamespace(answer=answer)
    assert learn(store, provider, lambda *args: events.append(args))
    assert not learn(store, provider, lambda *args: events.append(args))
    with store.connect() as db:
        assert setting(db, CURSOR) == ids[-1]
        assert [tuple(row) for row in db.execute("SELECT rule,origin FROM memory")] == [
            ("我偏好简短的周报", "automatic")
        ]
        assert [row[0] for row in db.execute("SELECT state FROM memory_candidate ORDER BY id")] == [
            "accepted", "pending"
        ]
    assert events == [("timeline", {})]
