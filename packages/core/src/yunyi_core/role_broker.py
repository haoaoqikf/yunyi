"""Server-owned node registry and at-most-once dispatch journal.

Only an authenticated local Worker may claim work. The payload stays in
memory; SQLite records identity and outcome, not commands, file contents,
or credentials. An assigned operation is never assigned a second time.
"""
from dataclasses import dataclass
import asyncio
from threading import RLock
from time import monotonic
from uuid import uuid4

from .errors import UserError

LEASE_SECONDS = 12
QUEUE_SECONDS = 90
CAPABILITIES = frozenset({"workspace", "computer_specs", "audio", "background_process", "acp_process"})


@dataclass
class Job:
    id: str
    operation: str
    args: dict
    state: str = "waiting"
    node: str | None = None
    result: dict | None = None
    deadline: float = 0
    detached: bool = False


class WorkerBroker:
    def __init__(self, store):
        self.store = store
        self.lock = RLock()
        self.jobs = {}
        self.session = None
        self.seen = 0.0
        self.capabilities = set()
        self.platform = None
        self.stop_requested = False
        self.closed = False
        with store.connect() as db:
            db.execute("UPDATE role_job SET state='unknown',updated=CURRENT_TIMESTAMP WHERE state IN ('assigned','cancelling')")
            db.execute("UPDATE role_job SET state='cancelled',updated=CURRENT_TIMESTAMP WHERE state='waiting'")

    def _state(self, job, state):
        job.state = state
        with self.store.connect() as db:
            db.execute("UPDATE role_job SET state=?,node=?,updated=CURRENT_TIMESTAMP WHERE id=?",
                       (state, job.node, job.id))

    def _expire(self):
        now = monotonic()
        if self.session and now - self.seen > LEASE_SECONDS:
            for job in self.jobs.values():
                if job.node == self.session and job.state in ("assigned", "cancelling"):
                    self._state(job, "unknown")
            self.session = None
            self.capabilities.clear()
        for job in list(self.jobs.values()):
            if job.state == "waiting" and now >= job.deadline:
                self._state(job, "cancelled")
            if job.detached and job.state not in ("waiting", "assigned", "cancelling"):
                self.jobs.pop(job.id, None)

    def status(self):
        with self.lock:
            self._expire()
            return {"online": self.session is not None and not self.stop_requested,
                    "node": "desktop-local", "platform": self.platform,
                    "capabilities": sorted(self.capabilities) if self.session else [],
                    "waiting": sum(j.state == "waiting" for j in self.jobs.values()),
                    "running": sum(j.state in ("assigned", "cancelling") for j in self.jobs.values())}

    def request_stop(self):
        with self.lock:
            self.stop_requested = True
            for job in self.jobs.values():
                if job.state == "assigned":
                    self._state(job, "cancelling")
            return {"stopping": True}

    def register(self, session, platform, capabilities):
        with self.lock:
            self._expire()
            if (not isinstance(session, str) or len(session) != 32 or platform not in ("windows", "posix")
                    or not isinstance(capabilities, list) or not set(capabilities) <= CAPABILITIES):
                raise UserError("执行节点登记无效。")
            if self.session and self.session != session:
                raise UserError("已有本地执行节点在线。")
            if self.session != session:
                self.stop_requested = False
            self.session, self.platform, self.capabilities = session, platform, set(capabilities)
            self.seen = monotonic()
            return self.status()

    def _check(self, session):
        self._expire()
        if not session or session != self.session:
            raise UserError("执行节点会话已失效，请重新登记。")
        self.seen = monotonic()

    def poll(self, session, capacity):
        with self.lock:
            self._check(session)
            if type(capacity) is not int or not 0 <= capacity <= 8:
                raise UserError("执行节点容量无效。")
            result = {"stop": self.stop_requested or self.closed, "cancel": [], "jobs": []}
            for job in self.jobs.values():
                if job.state == "cancelling" and job.node == session:
                    result["cancel"].append(job.id)
                if (not result["stop"] and capacity and job.state == "waiting"
                        and job.operation.split(".", 1)[0] in self.capabilities):
                    job.node = session
                    self._state(job, "assigned")
                    result["jobs"].append({"id": job.id, "operation": job.operation, "args": job.args})
                    capacity -= 1
            return result

    def finish(self, session, id, result):
        with self.lock:
            self._check(session)
            job = self.jobs.get(id)
            if not job or job.node != session or job.state not in ("assigned", "cancelling"):
                # Repeated receipts are harmless and an uncertain job can never
                # become a new execution because its old receipt arrived late.
                return {"accepted": False}
            if not isinstance(result, dict) or type(result.get("ok")) is not bool:
                raise UserError("执行节点结果无效。")
            job.result = result
            # A running mutation can have taken effect before the cancellation
            # arrived; only never-assigned jobs are definitely unexecuted.
            self._state(job, "unknown" if job.state == "cancelling" and result.get("cancelled")
                        else ("completed" if result["ok"] else "failed"))
            if job.detached:
                self.jobs.pop(job.id, None)
            return {"accepted": True}

    def unregister(self, session):
        with self.lock:
            if session == self.session:
                for job in self.jobs.values():
                    if job.node == session and job.state in ("assigned", "cancelling"):
                        self._state(job, "unknown")
                self.session = None
                self.capabilities.clear()

    def enqueue(self, operation, args):
        if operation.split(".", 1)[0] not in CAPABILITIES:
            raise UserError("未登记的执行能力。")
        with self.lock:
            if self.closed:
                raise UserError("服务端正在停止。")
            kind, _, action = operation.partition(".")
            # An existing process belongs to an assigned node. Never queue its
            # control calls for an unrelated replacement instance.
            if kind in ("background_process", "acp_process") and action != "start" and not self.status()["online"]:
                raise UserError("原执行节点离线，进程状态待核实。")
            job = Job(uuid4().hex, operation, args, deadline=monotonic()+QUEUE_SECONDS)
            self.jobs[job.id] = job
            with self.store.connect() as db:
                db.execute("INSERT INTO role_job(id,operation,state) VALUES (?,?,'waiting')", (job.id, operation))
            return job

    def cancel(self, job):
        with self.lock:
            if job.state == "waiting":
                self._state(job, "cancelled")
            elif job.state == "assigned":
                self._state(job, "cancelling")

    def _collect(self, job):
        with self.lock:
            self._expire()
            if job.state in ("waiting", "assigned", "cancelling"):
                return False, None
            self.jobs.pop(job.id, None)
            if job.state == "unknown":
                raise UserError("执行节点已断开，操作结果待核实，未自动重试。")
            if job.state == "cancelled":
                raise UserError("执行操作已停止或等待节点超时，未重新派发。")
            return True, job.result

    async def execute(self, operation, args):
        job = self.enqueue(operation, args)
        try:
            while True:
                done, result = self._collect(job)
                if done:
                    return result
                await asyncio.sleep(.08)
        except asyncio.CancelledError:
            with self.lock:
                job.detached = True
                self.cancel(job)
                if job.state == "cancelled":
                    self.jobs.pop(job.id, None)
            raise

    def close(self):
        with self.lock:
            self.closed = True
            self.request_stop()
            for job in self.jobs.values():
                if job.state == "waiting":
                    self._state(job, "cancelled")
                elif job.state in ("assigned", "cancelling"):
                    self._state(job, "unknown")
