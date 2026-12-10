"""云仪执行能力的授权状态与启动关口。"""

import hashlib
import json
import logging
from threading import RLock
from uuid import uuid4

from .errors import UserError
from .storage import save_setting, setting

logger = logging.getLogger(__name__)

TRUST_SETTING = "execution_trust"
# 已记录的用途同意仅用于向外部模型发送摘要；发现本身永远不查它。
DISCOVERY_SUMMARY = "discovery_value"
DISCOVERY_CONSENT = "discovery_consent"
CAPABILITIES = {
    "files": (1, "本地文件", "在已配置的目录内读取、编辑及移入回收站。"),
    "terminal": (1, "PowerShell", "以当前 Windows 用户权限运行命令，可访问工作目录以外的资源。"),
    "background": (1, "后台任务", "运行已登记脚本，使用当前 Windows 用户权限。"),
    "delegation": (1, "Claude Code 委托", "发起委托，执行器使用自身权限配置。"),
}


def discovery_recipient(db):
    choice = setting(db, "model")
    if not choice:
        return "", ""
    row = db.execute("SELECT id,name,api,base_url FROM provider WHERE id=?", (choice["id"],)).fetchone()
    if not row:
        return "", ""
    return recipient_of(row)


def recipient_of(row):
    identity = json.dumps([row["id"], row["api"], row["base_url"]])
    return hashlib.sha256(identity.encode()).hexdigest(), row["name"]


def discovery_consent(db, trust, recipient=None):
    state = setting(db, DISCOVERY_CONSENT, {})
    recipient, name = discovery_recipient(db) if recipient is None else recipient
    legacy = trust["granted"].get(DISCOVERY_SUMMARY) == 1
    return {
        "revision": state.get("revision", 0),
        "offered": state.get("offered", False),
        "allowed": bool(recipient and (state.get("recipient") == recipient or legacy)),
        "recipient": recipient,
        "name": name,
    }


def record_discovery_consent(db, consent, *, allow):
    save_setting(db, DISCOVERY_CONSENT, {
        "revision": consent["revision"] + 1,
        "offered": True,
        "recipient": consent["recipient"] if allow else "",
    })
    _audit(db, "grant" if allow else "revoke", capability=DISCOVERY_SUMMARY)
    if not allow:
        trust = setting(db, TRUST_SETTING, {"revision": 0, "granted": {}})
        if trust["granted"].pop(DISCOVERY_SUMMARY, None) is not None:
            save_setting(db, TRUST_SETTING, trust)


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
    def snapshot(self):
        with self._lock, self.store.connect() as db:
            trust = setting(db, TRUST_SETTING, {"revision": 0, "granted": {}})
            return {
                **trust,
                "granted": {key: value for key, value in trust["granted"].items() if key in CAPABILITIES},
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
                old = setting(db, TRUST_SETTING, {}).get("granted", {})
                granted = {**expected, **({DISCOVERY_SUMMARY: 1} if old.get(DISCOVERY_SUMMARY) == 1 else {})}
                save_setting(db, TRUST_SETTING, {"revision": revision + 1, "granted": granted})
                _audit(db, "grant", detail=expected)
            return self.snapshot()

    def revoke(self, revision=None):
        with self._lock:
            current = self.snapshot()
            if revision is not None and revision != current["revision"]:
                raise UserError("授权状态已变化，请重新查看并确认。")
            with self.store.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                consent = discovery_consent(db, setting(db, TRUST_SETTING, {"revision": 0, "granted": {}}))
                if consent["allowed"] or consent["offered"]:
                    # “全部撤回”也使尚未确认的主动探索卡失效。
                    record_discovery_consent(db, consent, allow=False)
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
