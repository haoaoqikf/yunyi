import pytest

from yunyi_core.errors import UserError
from yunyi_core.execution_trust import CAPABILITIES, ExecutionTrust
from yunyi_core.storage import Store


def scope():
    return {name: spec[0] for name, spec in CAPABILITIES.items()}


def test_global_grant_survives_restart_and_new_scope_requires_confirmation(tmp_path, monkeypatch):
    store = Store(tmp_path)
    trust = ExecutionTrust(store)
    old_scope = scope()
    trust.grant(0, old_scope)
    fresh = ExecutionTrust(Store(tmp_path))
    assert fresh.permits("files")

    monkeypatch.setitem(CAPABILITIES, "mail", (1, "邮件", "读取已配置邮箱。"))
    assert fresh.permits("files")
    assert not fresh.permits("mail")
    with pytest.raises(UserError):
        fresh.grant(1, old_scope)
    fresh.grant(1, scope())
    assert fresh.permits("mail")


def test_revocation_blocks_further_dispatch_and_cancels_inflight(tmp_path):
    store = Store(tmp_path)
    trust = ExecutionTrust(store)
    trust.grant(0, scope())
    stopped = []
    operation, value = trust.start(
        "terminal", lambda _: "started", lambda: stopped.append("terminal"), task="task-1"
    )
    assert value == "started"
    assert trust.revoke(1)["stop_requested"] == 1
    assert stopped == ["terminal"]
    with pytest.raises(UserError):
        trust.start("terminal", lambda _: pytest.fail("revoked work started"), lambda: None)
    with pytest.raises(UserError):
        trust.grant(1, scope())
    trust.finish(operation, "取消")
    with store.connect() as db:
        assert [row[0] for row in db.execute("SELECT action FROM execution_audit ORDER BY id")] == [
            "grant", "start", "revoke", "stop_requested", "finish"
        ]
