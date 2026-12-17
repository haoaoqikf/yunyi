import pytest

from yunyi_core.errors import UserError
from yunyi_core.execution_trust import CAPABILITIES, TRUST_SETTING, ExecutionTrust
from yunyi_core.storage import Store, save_setting, setting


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


def test_permission_management_in_conversation_without_model(tmp_path, vault):
    from yunyi_core.service import Service

    service = Service(tmp_path, lambda *_: None, vault, defer_polling=True)
    try:
        service.trust.grant(0, scope())
        service.send("查看你的权限。")
        card = next(s for s in service.timeline()["surfaces"] if s["kind"] == "execution_trust")
        assert card["payload"]["granted"] == scope()
        assert card["actions"] == [] and card["phase"] == "settled"
        assert not service.act(card["id"], "revoke_all", card["revision"])["applied"]
        service.send("撤回全部授权")
        confirmation = next(s for s in service.timeline()["surfaces"] if s["payload"].get("mode") == "revoke")
        assert service.send("撤回全部授权。")["locate_message"] == confirmation["message"]
        assert service.act(confirmation["id"], "revoke_all", confirmation["revision"])["applied"]
        assert not service.trust.permits("files")
        assert not service.act(confirmation["id"], "revoke_all", confirmation["revision"])["applied"]
    finally:
        service.close()


def test_concurrent_revocation_serializes_dispatch_and_invalidates_revision(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    trust = ExecutionTrust(Store(tmp_path))
    trust.grant(0, scope())
    entered, release, stopped = Event(), Event(), Event()

    def dispatch(_):
        entered.set()
        assert release.wait(3)

    with ThreadPoolExecutor(max_workers=2) as pool:
        running = pool.submit(trust.start, "terminal", dispatch, stopped.set)
        assert entered.wait(3)
        revoked = pool.submit(trust.revoke)
        release.set()
        operation, _ = running.result(timeout=3)
        assert revoked.result(timeout=3)["stop_requested"] == 1
        assert stopped.is_set()
    trust.grant(2, scope())
    assert not trust.still_permits("terminal", 1)
    trust.finish(operation, "已停止")


def test_emergency_stop_without_provider_revokes_and_cancels_waiting_delegation(tmp_path, vault):
    from yunyi_core.service import Service

    service = Service(tmp_path, lambda *_: None, vault, defer_polling=True)
    try:
        # 本用例只登记等待授权的任务，不启动适配器；无需本机 Python 恰好叫 .exe。
        adapter = tmp_path / "fake-adapter.exe"
        adapter.write_bytes(b"not executed")
        service.tasks.configure(str(adapter))
        task = service.tasks.prepare("测试委托")["id"]
        service.confirm_delegation(task, str(tmp_path))
        card = next(s for s in service.timeline()["surfaces"] if s["kind"] == "execution_trust")
        service.trust.grant(0, scope())
        result = service.handlers["trust.emergency_stop"]()
        assert result == {
            "revoked": True, "stop_requested": 0, "stop_unknown": 0, "queued_cancelled": 1,
        }
        assert service.timeline()["tasks"][0]["state"] == "已取消"
        assert not service.trust.permits("delegation")
        assert not service.act(card["id"], "grant_all", card["revision"])["applied"]
    finally:
        service.close()


def test_old_status_and_expired_grant_do_not_change_permission(tmp_path, vault):
    from datetime import datetime, timedelta, timezone

    from yunyi_core.service import Service

    service = Service(tmp_path, lambda *_: None, vault, defer_polling=True)
    try:
        service.surfaces.open("legacy", "execution_trust", "execution_trust", None,
                              {"mode": "status", **service.trust.snapshot()})
        service.send("开启全局执行授权")
        current = service.timeline()["surfaces"]
        assert next(card for card in current if card["id"] == "legacy")["phase"] == "settled"
        grant = next(card for card in current if card["payload"].get("mode") == "grant")
        assert service.send("开启全局执行授权。")["locate_message"] == grant["message"]
        service.surfaces.trust_now = lambda: datetime.now(timezone.utc) + timedelta(minutes=15)
        # 直接发送旧动作，不先刷新，验证核心不会竞态放行。
        result = service.act(grant["id"], "grant_all", grant["revision"])
        assert not result["applied"]
        assert result["surface"]["state"] == "已过期"
        assert service.trust.snapshot()["revision"] == 0
        assert not service.trust.permits("files")
        with service.store.connect() as db:
            assert db.execute("SELECT COUNT(*) FROM execution_audit").fetchone()[0] == 0
    finally:
        service.close()


def test_grant_stays_valid_when_followup_preflight_fails_and_task_can_retry(
    tmp_path, vault, monkeypatch,
):
    from fixtures.fake_provider import FakeProvider
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    work = tmp_path / "work"
    work.mkdir()
    target = work / "验收笔记.md"
    write = {"kind": "tool", "name": "write_file",
             "args": {"path": target.name, "content": "结论已核实"}}

    with FakeProvider("openai", [write, write, {"kind": "text", "text": "已写入。"}]) as provider:
        app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
        app.discovery.changed = lambda: None
        try:
            def configure(window, id=None):
                return app.handlers["provider.save"](
                    config={"name": "回环模型", "base_url": provider.base_url, "api": "openai",
                            "models": [{"id": "fake", "context_window": window}]},
                    id=id, key="fixture-key" if id is None else None, active_model="fake",
                )["id"]

            id = configure(262144)
            app.handlers["workspace.configure"](path=str(work))
            question = app.handlers["chat.send"](
                text="把结论写到 验收笔记.md。\n" + "与本任务有关的资料。" * 600,
            )["id"]
            timeline = app.handlers["timeline"]()
            grant = next(s for s in timeline["surfaces"] if s["kind"] == "execution_trust")
            assert [a["id"] for a in grant["actions"]] == ["grant_all", "cancel_task"]
            assert len(provider.requests) == 1 and not target.exists()

            configure(8192, id)
            with pytest.raises(UserError, match="超出模型窗口"):
                app.handlers["surface.act"](id=grant["id"], action="grant_all", revision=grant["revision"])
            after = app.handlers["timeline"]()
            original = next(m for m in after["messages"] if m["id"] == question)
            assert original["status"] == "失败" and "超出模型窗口" in original["detail"]["error"]
            assert app.trust.permits("files") and not target.exists() and len(provider.requests) == 1
            assert not next(s for s in after["surfaces"] if s["id"] == grant["id"])["actions"]
            board = app.handlers["runs.overview"]()["taskBoard"]
            assert board["active"] == []
            assert next(row for row in board["recent"] if row["question"] == question)["state"] == "failed"

            configure(262144, id)
            result = app.handlers["chat.retry"](id=question)
            assert result["id"] == question and result["reply_id"]
            assert target.read_text(encoding="utf-8") == "结论已核实"
            assert len(provider.requests) == 3
            assert not [
                s for s in app.handlers["timeline"]()["surfaces"]
                if s["kind"] == "execution_trust" and s["actions"]
            ]
        finally:
            app.close()
