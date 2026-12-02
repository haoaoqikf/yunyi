import json
from types import SimpleNamespace
from threading import Event

from yunyi_core.memory_learning import CURSOR, learn
from yunyi_core.storage import message, save_setting, setting
from yunyi_core.surfaces import Surfaces
from yunyi_core.memory_learning import decide
from yunyi_core.storage import Store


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
            # 推断与冲突候选同样只等待确认，不会自动写入。
            dict(kind="habit", rule="每天七点跑步", sources=ids[3:5],
                 sensitive=False, inferred=True, conflict=False),
            dict(kind="preference", rule="我偏好详细的周报", sources=ids[5:7],
                 sensitive=False, inferred=False, conflict=True),
        ])

    events = []
    provider = SimpleNamespace(answer=answer)
    surfaces = Surfaces(store, lambda *_: None)
    assert learn(store, provider, lambda *args: events.append(args), surfaces)
    assert not learn(store, provider, lambda *args: events.append(args))
    with store.connect() as db:
        assert setting(db, CURSOR) == ids[-1]
        assert [tuple(row) for row in db.execute("SELECT rule,origin FROM memory")] == [
            ("我偏好简短的周报", "automatic")
        ]
        assert [row[0] for row in db.execute("SELECT state FROM memory_candidate ORDER BY id")] == [
            "accepted", "pending", "pending", "pending"
        ]
    assert events == [("timeline", {})]
    surface = surfaces.get("memory_candidate:2")
    revision = surface["revision"]
    assert not decide(store, surfaces, surface, "edit", revision - 1, "修改值")
    assert decide(store, surfaces, surface, "edit", revision, "需要避开青霉素")
    assert not decide(store, surfaces, surface, "accept", revision, None)
    assert surfaces.project(surfaces.get(surface["id"]))["actions"] == []
    with store.connect() as db:
        assert db.execute("SELECT rule FROM memory WHERE origin='confirmed'").fetchone()[0] == "需要避开青霉素"


def test_learning_retries_same_batch_after_failure_and_shutdown(store):
    with store.connect() as db:
        save_setting(db, "model", {"id": "p", "model": "m"})
        for index in range(7):
            question = message(db, "用户", f"第 {index} 个问题")
            message(db, "云仪", "回答", reply_to=question)
        last = message(db, "用户", "第八个问题")

    calls = []
    stopping = Event()

    def answer(prompt, *_):
        calls.append(prompt)
        if len(calls) == 1:
            raise TimeoutError
        if len(calls) == 2:
            stopping.set()
        return "[]"

    providers = SimpleNamespace(answer=answer)
    emit = lambda *_: None
    assert not learn(store, providers, emit)
    assert not calls
    with store.connect() as db:
        message(db, "云仪", "回答", reply_to=last)
    assert not learn(store, providers, emit)
    assert not learn(store, providers, emit, stopping=stopping)
    reopened = Store(store.path.parent)
    with reopened.connect() as db:
        assert setting(db, CURSOR, 0) == 0
    assert learn(reopened, providers, emit)
    assert calls[0] == calls[1] == calls[2]
    with reopened.connect() as db:
        assert setting(db, CURSOR) == last
