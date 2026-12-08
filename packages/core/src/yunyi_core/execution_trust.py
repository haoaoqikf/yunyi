"""云仪执行能力的授权状态与启动关口。"""

import json
import logging
from threading import RLock
from uuid import uuid4

from .errors import UserError
from .storage import save_setting, setting

logger = logging.getLogger(__name__)

TRUST_SETTING = "execution_trust"
DISCOVERY_VALUE = "discovery_value"
CAPABILITIES = {
    "files": (1, "本地文件", "在已配置的目录内读取、编辑及移入回收站。"),
    "terminal": (1, "PowerShell", "以当前 Windows 用户权限运行命令，可访问工作目录以外的资源。"),
    "background": (1, "后台任务", "运行已登记脚本，使用当前 Windows 用户权限。"),
    "delegation": (1, "Claude Code 委托", "发起委托，执行器使用自身权限配置。"),
    DISCOVERY_VALUE: (1, "发现推荐", "后台把简短任务摘要和公开候选发送给当前配置的模型，用于筛选推荐。"),
}


def _audit(db, action, operation=None, capability=None, detail=None):
    db.execute(
        "INSERT INTO execution_audit(action,operation,capability,detail) VALUES (?,?,?,?)",
        (action, operation, capability, json.dumps(detail, ensure_ascii=False) if detail is not None else None),
    )


class ExecutionTrust:
    def __init__(self, store):
        self.store = store
        self._lock = RLock()
        self._running = {}
        # 仅继承此前单独明确开启的同一用途，不能用旧后台授权推断同意。
        with self.store.connect() as db:
            if setting(db, "discovery_semantic_enabled") is True:
                trust = setting(db, TRUST_SETTING, {"revision": 0, "granted": {}})
                if trust["granted"].get("background") == CAPABILITIES["background"][0]:
                    trust["granted"][DISCOVERY_VALUE] = CAPABILITIES[DISCOVERY_VALUE][0]
                    trust["revision"] += 1
                    save_setting(db, TRUST_SETTING, trust)
                    _audit(db, "migrate_explicit_discovery_consent", capability=DISCOVERY_VALUE)
            db.execute("DELETE FROM settings WHERE name='discovery_semantic_enabled'")


    def snapshot(self):
        with self._lock, self.store.connect() as db:
            trust = setting(db, TRUST_SETTING, {"revision": 0, "granted": {}})
            return {
                **trust,
                "capabilities": [
                    {"id": key, "version": version, "label": label, "description": description}
                    for key, (version, label, description) in CAPABILITIES.items()
                ],
            }

    def permits(self, capability):
        spec = CAPABILITIES.get(capability)
        return spec is not None and self.snapshot()["granted"].get(capability) == spec[0]

    def still_permits(self, capability, revision):
        current = self.snapshot()
        spec = CAPABILITIES.get(capability)
        return (
            current["revision"] == revision and spec is not None
            and current["granted"].get(capability) == spec[0]
        )

    def grant(self, revision, scope):
        with self._lock:
            current = self.snapshot()
            expected = {item["id"]: item["version"] for item in current["capabilities"]}
            if revision != current["revision"] or scope != expected:
                raise UserError("授权范围已变化，请重新查看并确认。")
            with self.store.connect() as db:
                save_setting(db, TRUST_SETTING, {"revision": revision + 1, "granted": expected})
                _audit(db, "grant", detail=expected)
            return self.snapshot()

    def revoke(self, revision=None):
        with self._lock:
            current = self.snapshot()
            if revision is not None and revision != current["revision"]:
                raise UserError("授权状态已变化，请重新查看并确认。")
            with self.store.connect() as db:
                save_setting(db, TRUST_SETTING, {"revision": current["revision"] + 1, "granted": {}})
                _audit(db, "revoke", detail=current["granted"])
            running = tuple(self._running.items())
        failed = 0
        for operation, (capability, cancel) in running:
            try:
                cancel()
                action = "stop_requested"
            except Exception:
                logger.warning("执行停止请求失败，操作 %s", operation)
                action = "stop_unknown"
                failed += 1
            with self.store.connect() as db:
                _audit(db, action, operation, capability)
        return {
            "revoked": True, "stop_requested": len(running) - failed,
            "stop_unknown": failed,
        }

    def start(self, capability, dispatch, cancel, *, task=None):
        """在锁内登记并派发。派发函数只启动操作，不等待操作结果。"""
        with self._lock:
            if not self.permits(capability):
                raise UserError("执行此操作需要全局授权。")
            operation = str(uuid4())
            with self.store.connect() as db:
                _audit(db, "start", operation, capability, {"task": task})
            self._running[operation] = (capability, cancel)
            try:
                return operation, dispatch(operation)
            except BaseException:
                self.finish(operation, "待核实")
                raise

    def finish(self, operation, result):
        with self._lock:
            active = self._running.get(operation)
            if active is None:
                return
            capability, _ = active
            with self.store.connect() as db:
                _audit(db, "finish", operation, capability, {"result": result})
            del self._running[operation]
