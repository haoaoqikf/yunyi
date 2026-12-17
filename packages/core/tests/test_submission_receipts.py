from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import uuid4

import pytest

from yunyi_core.errors import UserError
from yunyi_core.storage import message
from yunyi_core.submission_receipts import SubmissionReceipts


def register(store, text="问题"):
    with store.connect() as db:
        return {"id": message(db, "用户", text)}


def test_receipt_transaction_and_retry_after_restart(store):
    id = str(uuid4())
    receipts = SubmissionReceipts(store)
    assert receipts.status(id) == {"state": "missing"}

    def rollback():
        with store.connect() as db:
            message(db, "用户", "未提交")
            raise ValueError

    with pytest.raises(ValueError):
        receipts.submit(id, "hash", rollback)
    assert receipts.status(id) == {"state": "missing"}
    created = receipts.submit(id, "hash", lambda: register(store))
    reopened = SubmissionReceipts(store)
    assert reopened.status(id) == {"state": "registered", **created}
    assert reopened.submit(id, "hash", lambda: pytest.fail("duplicate execution")) == created
    with pytest.raises(UserError):
        reopened.submit(id, "changed", lambda: pytest.fail("collision"))
    with store.connect() as db:
        assert [row["body"] for row in db.execute("SELECT body FROM message")] == ["问题"]


def test_uncertain_inflight_is_distinct_from_missing_and_registered(store):
    id = str(uuid4())
    receipts = SubmissionReceipts(store)
    begun, resume = Event(), Event()

    def run():
        begun.set()
        assert resume.wait(5)
        return register(store)

    with ThreadPoolExecutor() as pool:
        first = pool.submit(receipts.submit, id, "hash", run)
        try:
            assert begun.wait(5)
            assert receipts.status(id) == {"state": "pending"}
            assert receipts.submit(id, "hash", lambda: pytest.fail("duplicate")) == {"submission_pending": True}
        finally:
            resume.set()
        result = first.result(timeout=5)
        assert receipts.status(id) == {"state": "registered", **result}


def test_separate_receivers_race_without_second_committed_question(store):
    from threading import Barrier

    id = str(uuid4())
    gate = Barrier(2)

    def once():
        gate.wait(5)
        return register(store)

    with ThreadPoolExecutor(max_workers=2) as pool:
        calls = [pool.submit(SubmissionReceipts(store).submit, id, "hash", once) for _ in range(2)]
        first, second = [future.result(timeout=8) for future in calls]
    assert first == second
    with store.connect() as db:
        assert db.execute("SELECT count(*) FROM message").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM submission_receipt").fetchone()[0] == 1
