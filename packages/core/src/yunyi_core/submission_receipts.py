"""Durable registration for independent children of a parallel submission."""

from contextvars import ContextVar
from sqlite3 import IntegrityError
from threading import Lock
from uuid import UUID

from .errors import UserError

_registration = ContextVar("submission_registration", default=None)


def record_message(db, role, id):
    submission = _registration.get()
    if role != "用户" or submission is None or submission[2] is not None:
        return
    # This INSERT shares the question's transaction. A lost RPC reply can
    # therefore never leave a committed question without its receipt.
    db.execute(
        "INSERT INTO submission_receipt(id, question, fingerprint) VALUES (?,?,?)",
        (submission[0], id, submission[1]),
    )
    submission[2] = id


class SubmissionReceipts:
    def __init__(self, store):
        self.store = store
        self.lock = Lock()
        self.active = {}

    @staticmethod
    def _id(value):
        try:
            if str(UUID(value)) == value:
                return value
        except (ValueError, TypeError, AttributeError):
            pass
        raise UserError("并行任务的提交编号无效。")

    def _lookup(self, id):
        with self.store.connect() as db:
            return db.execute("SELECT question,fingerprint FROM submission_receipt WHERE id=?", (id,)).fetchone()

    def status(self, submission_id):
        id = self._id(submission_id)
        with self.lock:
            row = self._lookup(id)
            if row:
                return {"state": "registered", "id": row["question"]}
            return {"state": "pending" if id in self.active else "missing"}

    def submit(self, submission_id, fingerprint, operation):
        id = self._id(submission_id)
        with self.lock:
            row = self._lookup(id)
            previous = row["fingerprint"] if row else self.active.get(id)
            if previous is not None and previous != fingerprint:
                raise UserError("同一提交编号不能用于不同的并行任务。")
            if row:
                return {"id": row["question"]}
            if id in self.active:
                return {"submission_pending": True}
            self.active[id] = fingerprint
        token = _registration.set([id, fingerprint, None])
        try:
            try:
                return operation()
            except IntegrityError:
                # Two app instances can race across processes. The unique
                # receive record rolls back the second question with it.
                row = self._lookup(id)
                if row and row["fingerprint"] == fingerprint:
                    return {"id": row["question"]}
                raise
        finally:
            _registration.reset(token)
            with self.lock:
                self.active.pop(id, None)
