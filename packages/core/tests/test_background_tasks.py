import json
import sys
from datetime import datetime, timedelta, timezone
from threading import Event
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest

from yunyi_core import background
from yunyi_core.background import BackgroundTasks, check_script, next_time, now
from yunyi_core.errors import UserError
from yunyi_core.execution_trust import ExecutionTrust
from yunyi_core.storage import Store


@pytest.fixture
def external_store():
    with TemporaryDirectory(prefix='yunyi-background-') as directory:
        yield Store(Path(directory))


def test_real_powershell_delivery_dedup_and_restart(external_store, vault):
    store = external_store
    events = []
    wake = Event()
    trust = ExecutionTrust(store)
    tasks = BackgroundTasks(store, trust, vault, lambda *args: events.append(args), wake)
    folder = tasks.directory("example")
    folder.mkdir(parents=True)
    script = """[Console]::OutputEncoding=[Text.Encoding]::UTF8
@{ kind='notification'; text='任务测试'; source='本地测试'; key='same' } | ConvertTo-Json -Compress
"""
    check_script(script)
    (folder / "v1.ps1").write_text(script, encoding="utf-8-sig")
    schedule = {"kind": "interval", "seconds": 60}
    with pytest.raises(UserError, match="全局授权"):
        tasks.save("example", "测试", "v1.ps1", schedule)
    trust.grant(0, {item["id"]: item["version"] for item in trust.snapshot()["capabilities"]})
    task = tasks.save("example", "测试", "v1.ps1", schedule, delivery="notification")
    for _ in range(2):
        tasks.action("example", "run", task["revision"])
        thread = tasks.running.get("example")
        if thread:
            thread[0].join(8)
        assert tasks.get("example")["runs"][0]["state"] == "完成"
    assert [name for name, _ in events].count("reminder") == 1
    with store.connect() as db:
        assert db.execute("SELECT count(*) FROM message").fetchone()[0] == 1
        assert not db.execute("SELECT 1 FROM sqlite_master WHERE name='pr_event'").fetchone()
    tasks.close()
    trust = ExecutionTrust(Store(store.path.parent))
    reopened = BackgroundTasks(store, trust, vault, lambda *_: None, wake)
    assert len(reopened.get("example")["runs"]) == 2
    with store.connect() as db:
        db.execute("UPDATE background_task SET due=? WHERE id='example'", (now().isoformat(),))
    reopened.tick()
    thread = reopened.running.get("example")
    if thread:
        thread[0].join(8)
    runs = reopened.get("example")["runs"]
    assert len(runs) == 3
    assert runs[0]["state"] == "完成"
    paused = reopened.action("example", "pause", task["revision"])
    assert paused["due"] is None
    with pytest.raises(UserError, match="已变化"):
        reopened.action("example", "resume", task["revision"])
    resumed = reopened.action("example", "resume", paused["revision"])
    trust.revoke()
    with pytest.raises(UserError, match="全局授权"):
        reopened.action("example", "run", resumed["revision"])
    reopened.close()


def test_same_day_and_bounded_interval():
    stamp = now().replace(hour=0, minute=0, second=0, microsecond=0)
    assert next_time({"kind": "interval", "seconds": 60}, stamp) == stamp + timedelta(minutes=1)
    daily = {"kind": "daily", "time": "09:00", "zone": "Asia/Shanghai"}
    next_due = next_time(daily, stamp)
    assert next_due == stamp + timedelta(hours=1)
    assert next_time(daily, next_due) == next_due + timedelta(days=1)


@pytest.mark.parametrize(("minute", "late"), [(0, False), (1, True)])
def test_daily_missed_slot_persists_without_a_fake_run_or_delivery(external_store, vault, monkeypatch, minute, late):
    trust = ExecutionTrust(external_store)
    trust.grant(0, {item["id"]: item["version"] for item in trust.snapshot()["capabilities"]})
    schedule = {"kind": "daily", "time": "09:00", "zone": "Asia/Shanghai"}
    due = datetime(2026, 12, 13, 1, tzinfo=timezone.utc)
    stamp = datetime(2026, 12, 15, 3, minute, tzinfo=timezone.utc)
    monkeypatch.setattr(background, "now", lambda: stamp)
    with external_store.connect() as db:
        db.execute("""INSERT INTO background_task (id,name,script,digest,schedule,timeout,delivery,due,state,revision)
            VALUES ('daily','每日简报','script.ps1','test',?,120,'notification',?,'启用',1)""",
                   (json.dumps(schedule), due.isoformat()))
    events = []
    fired = []
    emit = lambda name, _: events.append(name)
    tasks = BackgroundTasks(external_store, trust, vault, emit, Event())
    monkeypatch.setattr(tasks, "_start", lambda task: fired.append(task["due"]))
    tasks.tick()
    missed = datetime(2026, 12, 15 if late else 14, 1, tzinfo=timezone.utc).isoformat()
    assert tasks.get()["items"][0]["last_missed"] == missed
    assert tasks.get("daily")["runs"] == []
    if late:
        assert tasks.get("daily")["due"] == datetime(2026, 12, 16, 1, tzinfo=timezone.utc).isoformat()
        assert fired == []
        tasks.tick()
    else:
        assert fired == [datetime(2026, 12, 15, 1, tzinfo=timezone.utc).isoformat()]
    assert events == ["timeline"]
    tasks.close()
    reopened = BackgroundTasks(external_store, trust, vault, emit, Event())
    assert reopened.get("daily")["last_missed"] == missed
    assert reopened.get("daily")["runs"] == []
    with external_store.connect() as db:
        assert db.execute("SELECT COUNT(*) FROM message").fetchone()[0] == 0
    reopened.close()


@pytest.mark.parametrize(("cancel", "expected"), [
    ("timeout", "超时"), ("pause", "已停止"), ("revoke", "已停止"), ("current-run", "已停止"),
])
def test_inflight_task_stops_without_delivery(external_store, vault, monkeypatch, cancel, expected):
    if not (background.shutil.which("pwsh") or background.shutil.which("powershell")):
        # Exercise real process termination on machines without PowerShell.
        launch = background.subprocess.Popen
        monkeypatch.setattr(background, "check_script", lambda _: None)
        monkeypatch.setattr(background.shutil, "which", lambda _: sys.executable)
        monkeypatch.setattr(background.subprocess, "Popen", lambda args, **kwargs: launch(
            [args[0], "-c", "import time; time.sleep(120)"], **kwargs,
        ))
    store = external_store
    trust = ExecutionTrust(store)
    trust.grant(0, {item["id"]: item["version"] for item in trust.snapshot()["capabilities"]})
    events = []
    tasks = BackgroundTasks(store, trust, vault, lambda *args: events.append(args), Event())
    folder = tasks.directory("slow")
    folder.mkdir(parents=True)
    (folder / "v1.ps1").write_text("Start-Sleep -Seconds 120", encoding="utf-8")
    task = tasks.save(
        "slow", "长任务", "v1.ps1", {"kind": "interval", "seconds": 60},
        timeout=1 if cancel == "timeout" else 30,
    )
    try:
        tasks.action("slow", "run", task["revision"])
        thread, _, run = tasks.running["slow"]
        if cancel == "current-run":
            assert tasks.stop_run("slow", "previous-run") == {"requested": False}
            assert tasks.stop_run("slow", run) == {"requested": True}
            assert tasks.get("slow")["state"] == "启用"
        if cancel == "pause":
            tasks.action("slow", "pause", task["revision"])
        if cancel == "revoke":
            assert trust.revoke()["stop_requested"] == 1
        thread.join(10)
        assert not thread.is_alive()
        finished = tasks.get("slow")["runs"][0]
        assert finished["state"] == expected
        assert finished["diagnostic"] == ("脚本运行超过任务超时限制。" if cancel == "timeout" else None)
        assert finished["result"] is None
        assert not any(name == "reminder" for name, _ in events)
        with store.connect() as db:
            recorded = db.execute("""
                SELECT detail FROM execution_audit WHERE action='finish' AND capability='background'
            """).fetchone()
        assert json.loads(recorded["detail"]) == {"result": expected}
    finally:
        tasks.close()


@pytest.mark.parametrize("invalidate", ["pause", "revoke", "stop_run", None])
def test_late_ordinary_result_is_not_delivered_after_invalidation(
    external_store, vault, monkeypatch, invalidate
):
    """A script can have exited before the user stops its still-running task."""
    from types import SimpleNamespace

    trust = ExecutionTrust(external_store)
    trust.grant(0, {item["id"]: item["version"] for item in trust.snapshot()["capabilities"]})
    events = []
    tasks = BackgroundTasks(external_store, trust, vault, lambda *event: events.append(event), Event())
    folder = tasks.directory("ordinary")
    folder.mkdir(parents=True)
    (folder / "v1.ps1").write_text("synthetic fixture", encoding="utf-8")
    monkeypatch.setattr(background, "check_script", lambda _: None)
    task = tasks.save("ordinary", "测试提醒", "v1.ps1", {"kind": "interval", "seconds": 60},
                      delivery="notification")
    output = json.dumps({"kind": "notification", "text": "旧的结果", "key": "old", "source": "测试"})
    result_read, continue_read = Event(), Event()
    validate = tasks._validate_result

    def wait_after_process_exit(result):
        result = validate(result)
        result_read.set()
        assert continue_read.wait(5), "test timed out waiting to settle"
        return result

    monkeypatch.setattr(tasks, "_validate_result", wait_after_process_exit)
    monkeypatch.setattr(background.shutil, "which", lambda _: "fixture-powershell")
    monkeypatch.setattr(background.subprocess, "Popen", lambda *a, **kw: SimpleNamespace(
        communicate=lambda **kw: (output.encode("utf-8"), b""), poll=lambda: 0, returncode=0,
    ))
    try:
        tasks.action("ordinary", "run", task["revision"])
        thread, _, run = tasks.running["ordinary"]
        assert result_read.wait(5)
        if invalidate == "revoke":
            trust.revoke()
        elif invalidate == "pause":
            tasks.action("ordinary", "pause", task["revision"])
        elif invalidate == "stop_run":
            assert tasks.stop_run("ordinary", run) == {"requested": True}
        continue_read.set()
        thread.join(5)
        assert not thread.is_alive()
        finished = tasks.get("ordinary")["runs"][0]
        assert finished["state"] == ("已停止" if invalidate else "完成")
        assert finished["result"] == (None if invalidate else json.dumps(json.loads(output), ensure_ascii=False))
        expected_deliveries = 0 if invalidate else 1
        assert sum(name == "reminder" for name, _ in events) == expected_deliveries
        with external_store.connect() as db:
            assert db.execute("SELECT COUNT(*) FROM message").fetchone()[0] == expected_deliveries
            assert db.execute("SELECT COUNT(*) FROM background_delivery").fetchone()[0] == expected_deliveries
    finally:
        continue_read.set()
        tasks.close()


@pytest.mark.parametrize("inactive", ["pause", "stop"])
def test_inactive_plan_cannot_start_script_even_with_current_revision(
    external_store, vault, monkeypatch, inactive
):
    """The desktop action endpoint must enforce the same gate as its buttons."""
    trust = ExecutionTrust(external_store)
    trust.grant(0, {item["id"]: item["version"] for item in trust.snapshot()["capabilities"]})
    tasks = BackgroundTasks(external_store, trust, vault, lambda *_: None, Event())
    folder = tasks.directory("frozen")
    folder.mkdir(parents=True)
    (folder / "v1.ps1").write_text("# test fixture", encoding="utf-8")
    marker = folder / "started"
    launch = background.subprocess.Popen
    monkeypatch.setattr(background, "check_script", lambda _: None)
    monkeypatch.setattr(background.shutil, "which", lambda _: sys.executable)
    monkeypatch.setattr(background.subprocess, "Popen", lambda args, **kwargs: launch(
        [args[0], "-c", "from pathlib import Path; Path('started').touch()"], **kwargs,
    ))
    active = tasks.save("frozen", "测试计划", "v1.ps1", {"kind": "interval", "seconds": 60})
    try:
        updated = tasks.action("frozen", inactive, active["revision"])
        error = None
        try:
            tasks.action("frozen", "run", updated["revision"])
        except UserError as exc:
            error = str(exc)
        running = tasks.running.get("frozen")
        if running:
            running[0].join(5)
            assert not running[0].is_alive()
        assert not marker.exists(), "the inactive plan executed its script"
        assert error == "只有启用的后台任务可以立即运行。"
        assert tasks.get("frozen")["runs"] == []
        with external_store.connect() as db:
            assert db.execute("""
                SELECT COUNT(*) FROM execution_audit WHERE action='start' AND capability='background'
            """).fetchone()[0] == 0
    finally:
        tasks.close()


@pytest.mark.parametrize("prior", ["scheduled", "rescheduled", "manual", "manual-at-due", "none", "legacy-paused"])
def test_resuming_once_plan_only_restores_unconsumed_schedule(
    external_store, vault, monkeypatch, prior,
):
    from functools import partial

    at = datetime(2026, 12, 18, 2, tzinfo=timezone.utc)
    monkeypatch.setattr(background, "now", lambda: at - timedelta(minutes=10))
    trust = ExecutionTrust(external_store)
    trust.grant(0, {item["id"]: item["version"] for item in trust.snapshot()["capabilities"]})
    make_tasks = partial(BackgroundTasks, external_store, trust, vault, lambda *_: None, Event())
    tasks = make_tasks()
    folder = tasks.directory("once")
    folder.mkdir(parents=True)
    (folder / "v1.ps1").write_text("# test fixture", encoding="utf-8")
    marker = folder / "started"
    script = (
        "import json\n"
        "with open('started','a') as marker: marker.write('run\\n')\n"
        "print(json.dumps({'kind': 'silent'}))"
    )
    launch = background.subprocess.Popen
    monkeypatch.setattr(background, "check_script", lambda _: None)
    monkeypatch.setattr(background.shutil, "which", lambda _: sys.executable)
    monkeypatch.setattr(background.subprocess, "Popen", lambda args, **kwargs: launch(
        [args[0], "-c", script],
        **kwargs,
    ))

    def wait_running(tasks):
        active = tasks.running.get("once")
        if active:
            active[0].join(5)
            assert not active[0].is_alive()

    task = tasks.save("once", "仅一次", "v1.ps1", {"kind": "once", "at": at.isoformat()})
    try:
        if prior.startswith("manual"):
            if prior == "manual-at-due":
                monkeypatch.setattr(background, "now", lambda: at)
            tasks.action("once", "run", task["revision"])
            wait_running(tasks)
        elif prior in ("scheduled", "rescheduled"):
            monkeypatch.setattr(background, "now", lambda: at)
            tasks.tick()
            wait_running(tasks)
            assert tasks.get("once")["due"] is None
            if prior == "rescheduled":
                task = tasks.save("once", "明确重新排程", "v1.ps1", task["schedule"],
                                  revision=task["revision"])
        paused = tasks.action("once", "pause", task["revision"])
        assert paused["due"] is None
        if prior == "legacy-paused":
            with external_store.connect() as db:
                db.execute("UPDATE background_task SET due=NULL WHERE id='once'")
        tasks.close()

        tasks = make_tasks()
        monkeypatch.setattr(background, "now", lambda: at + timedelta(minutes=10))
        resumed = tasks.action("once", "resume", paused["revision"])
        tasks.tick()
        wait_running(tasks)
        expected_runs = 2 if prior.startswith("manual") or prior == "rescheduled" else 1
        assert marker.read_text().splitlines() == ["run"] * expected_runs
        assert resumed["due"] == (None if prior == "scheduled" else at.isoformat())
        runs = tasks.get("once")["runs"]
        assert len(runs) == expected_runs
        assert all(run["state"] == "完成" for run in runs)
        assert tasks.get("once")["due"] is None
    finally:
        tasks.close()


@pytest.mark.parametrize("kind", ["once", "daily"])
@pytest.mark.parametrize("start_failed", [True, False])
def test_only_process_launch_failure_can_retry_original_slot(
    external_store, vault, monkeypatch, kind, start_failed,
):
    at = datetime(2026, 12, 18, 2, tzinfo=timezone.utc)
    stamp = at - timedelta(minutes=5)
    monkeypatch.setattr(background, "now", lambda: stamp)
    trust = ExecutionTrust(external_store)
    trust.grant(0, {entry["id"]: entry["version"] for entry in trust.snapshot()["capabilities"]})
    tasks = BackgroundTasks(external_store, trust, vault, lambda *_: None, Event())
    folder = tasks.directory("launch-retry")
    folder.mkdir(parents=True)
    (folder / "v1.ps1").write_text("# test fixture", encoding="utf-8")
    marker = folder / "ran"
    launch = background.subprocess.Popen
    attempts = []

    def sometimes_unavailable(args, **kwargs):
        attempts.append(stamp)
        if start_failed and len(attempts) == 1:
            raise OSError("temporary launcher failure")
        end = "print(json.dumps({'kind':'silent'}))" if start_failed else "raise SystemExit(7)"
        script = f"import json; from pathlib import Path; Path('ran').touch(); {end}"
        return launch([args[0], "-c", script], **kwargs)

    monkeypatch.setattr(background, "check_script", lambda _: None)
    monkeypatch.setattr(background.shutil, "which", lambda _: sys.executable)
    monkeypatch.setattr(background.subprocess, "Popen", sometimes_unavailable)
    schedule = {"kind": "once", "at": at.isoformat()} if kind == "once" else {
        "kind": "daily", "zone": "UTC", "time": "02:00",
    }
    tasks.save("launch-retry", "补试启动", "v1.ps1", schedule)
    try:
        def wait_running():
            active = tasks.running.get("launch-retry")
            if active:
                active[0].join(5)
                assert not active[0].is_alive()

        stamp = at
        tasks.tick()
        wait_running()
        first = tasks.get("launch-retry")
        assert first["runs"][0]["state"] == "失败"
        next_due = (at + timedelta(days=1)).isoformat() if kind == "daily" else None
        if not start_failed:
            assert marker.is_file()
            assert first["runs"][0]["diagnostic"] == "PowerShell 退出码为 7。"
            assert first["due"] == next_due
            stamp += timedelta(minutes=1)
            tasks.tick()
            assert attempts == [at]
            assert len(tasks.get("launch-retry")["runs"]) == 1
            return
        assert first["runs"][0]["diagnostic"] == "无法启动 PowerShell。"
        assert not marker.exists()
        assert first["due"] == at.isoformat()
        stamp = at + timedelta(seconds=59)
        tasks.tick()
        assert attempts == [at]

        stamp = at + timedelta(seconds=60)
        tasks.tick()
        wait_running()
        assert marker.is_file()
        latest = tasks.get("launch-retry")
        assert [(run["state"], run["scheduled"]) for run in latest["runs"]] == [
            ("完成", at.isoformat()), ("失败", at.isoformat()),
        ]
        assert latest["due"] == next_due
    finally:
        tasks.close()


@pytest.mark.parametrize("at", [
    "2026-12-18T02:00:00+00:99",
    "2026-12-18T02:00:00+1260",
    "0001-01-01T00:00:00+01:00",
])
def test_once_schedule_rejects_invalid_utc_offset_without_changing_task(
    external_store, vault, monkeypatch, at,
):
    trust = ExecutionTrust(external_store)
    trust.grant(0, {entry["id"]: entry["version"] for entry in trust.snapshot()["capabilities"]})
    tasks = BackgroundTasks(external_store, trust, vault, lambda *_: None, Event())
    folder = tasks.directory("offset")
    folder.mkdir(parents=True)
    (folder / "v1.ps1").write_text("# test fixture", encoding="utf-8")
    monkeypatch.setattr(background, "check_script", lambda _: None)
    try:
        original = tasks.save(
            "offset", "时区校验", "v1.ps1",
            {"kind": "once", "at": "2026-12-18T08:00+05:45"},
        )
        assert original["due"] == "2026-12-18T02:15:00+00:00"
        with pytest.raises(UserError, match="带时区的指定时间"):
            tasks.save(
                "offset", "时区校验", "v1.ps1",
                {"kind": "once", "at": at}, revision=original["revision"],
            )
        assert tasks.get("offset") == original
    finally:
        tasks.close()


@pytest.mark.parametrize("vault_error", ["locked", "os"])
def test_unavailable_task_vault_keeps_schedule_and_can_recover(
    external_store, vault, monkeypatch, vault_error,
):
    from keyring.errors import KeyringLocked
    from yunyi_core.service import Service

    start = datetime(2026, 12, 18, 2, tzinfo=timezone.utc)
    stamp = start - timedelta(minutes=5)
    monkeypatch.setattr(background, "now", lambda: stamp)
    monkeypatch.setattr(background, "check_script", lambda _: None)
    monkeypatch.setattr(background.shutil, "which", lambda _: sys.executable)
    real_launch = background.subprocess.Popen
    launches = []

    def launch(args, **kwargs):
        launches.append(stamp)
        return real_launch([args[0], "-c", "print('{\"kind\":\"silent\"}')"], **kwargs)

    monkeypatch.setattr(background.subprocess, "Popen", launch)
    broken = True
    vault_get = vault.get

    def get_secret(name):
        if broken and name == "task_secret:recover":
            exception = KeyringLocked if vault_error == "locked" else OSError
            raise exception("fixture vault backend detail")
        return vault_get(name)

    monkeypatch.setattr(vault, "get", get_secret)
    app = Service(external_store.path.parent, lambda *_: None, vault, defer_polling=True)
    try:
        app.trust.grant(0, {entry["id"]: entry["version"] for entry in app.trust.snapshot()["capabilities"]})
        folder = app.background.directory("recover")
        folder.mkdir(parents=True)
        (folder / "v1.ps1").write_text("# test fixture", encoding="utf-8")
        app.handlers["background.save"](
            id="recover", name="凭据故障恢复", script="v1.ps1",
            schedule={"kind": "once", "at": start.isoformat()},
        )
        stamp = start
        app.background.tick()
        first = app.handlers["background.get"](id="recover")
        assert first["due"] == start.isoformat()
        assert first["runs"][0]["state"] == "失败"
        assert first["runs"][0]["diagnostic"] == "暂时无法读取后台任务凭据。"
        assert first["error"] == "暂时无法读取后台任务凭据。"
        assert "fixture vault backend detail" not in json.dumps(first)
        assert not launches

        broken = False
        stamp = start + timedelta(seconds=59)
        app.background.tick()
        assert not launches
        stamp = start + timedelta(minutes=1)
        app.background.tick()
        active = app.background.running.get("recover")
        if active:
            active[0].join(5)
            assert not active[0].is_alive()
        recovered = app.handlers["background.get"](id="recover")
        assert recovered["error"] is None
        assert recovered["due"] is None
        assert launches == [stamp]
        assert [(run["state"], run["scheduled"]) for run in recovered["runs"]] == [
            ("完成", start.isoformat()), ("失败", start.isoformat()),
        ]
    finally:
        app.close()


def test_successful_manual_run_clears_previous_launch_error_without_consuming_schedule(
    external_store, vault, monkeypatch,
):
    from yunyi_core.service import Service

    start = datetime(2026, 12, 19, 2, tzinfo=timezone.utc)
    stamp = start - timedelta(minutes=5)
    monkeypatch.setattr(background, "now", lambda: stamp)
    monkeypatch.setattr(background, "check_script", lambda _: None)
    monkeypatch.setattr(background.shutil, "which", lambda _: sys.executable)
    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    local_launch = background.subprocess.Popen
    launches = []
    unavailable = True

    def launch(args, **kwargs):
        if unavailable:
            raise OSError("fixture launcher unavailable")
        launches.append(stamp)
        return local_launch([args[0], "-c", "print('{\"kind\":\"silent\"}')"], **kwargs)

    monkeypatch.setattr(background.subprocess, "Popen", launch)
    app = Service(external_store.path.parent, lambda *_: None, vault, defer_polling=True)
    try:
        app.trust.grant(0, {entry["id"]: entry["version"] for entry in app.trust.snapshot()["capabilities"]})
        folder = app.background.directory("launch-recovery")
        folder.mkdir(parents=True)
        (folder / "v1.ps1").write_text("# test fixture", encoding="utf-8")
        saved = app.handlers["background.save"](
            id="launch-recovery", name="启动恢复", script="v1.ps1",
            schedule={"kind": "once", "at": start.isoformat()},
        )
        stamp = start
        app.background.tick()
        failed = app.handlers["background.get"](id="launch-recovery")
        assert failed["error"] == "PowerShell 无法启动"
        assert failed["due"] == start.isoformat()

        stamp = start + timedelta(seconds=10)
        run = lambda: app.handlers["background.action"](
            id="launch-recovery", action="run", revision=saved["revision"],
        )
        with pytest.raises(OSError, match="fixture launcher unavailable"):
            run()
        assert app.handlers["background.get"](id="launch-recovery")["error"] == failed["error"]

        unavailable = False
        recovered = run()
        active = app.background.running.get("launch-recovery")
        if active:
            active[0].join(5)
            assert not active[0].is_alive()
        view = app.handlers["background.get"](id="launch-recovery")
        assert [entry["state"] for entry in view["runs"]] == ["完成", "失败", "失败"]
        assert launches == [stamp]
        assert view["due"] == recovered["due"] == start.isoformat()
        assert view["error"] is recovered["error"] is None
        assert app.handlers["background.get"]()["items"][0]["error"] is None
        stamp = start + timedelta(seconds=59)
        app.background.tick()
        assert len(launches) == 1
        assert app.handlers["background.get"](id="launch-recovery")["due"] == start.isoformat()
    finally:
        app.close()


@pytest.mark.parametrize("failure", ["shell", "spawn"])
def test_first_sample_recovers_after_prelaunch_failure_and_restart(
    external_store, vault, monkeypatch, failure,
):
    from fixtures.fake_provider import FakeProvider
    from yunyi_core.service import Service

    stamp = datetime(2026, 12, 20, 2, tzinfo=timezone.utc)
    original = stamp
    monkeypatch.setattr(background, "now", lambda: stamp)
    monkeypatch.setattr(background, "check_script", lambda _: None)
    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    available = False
    monkeypatch.setattr(background.shutil, "which", lambda _: sys.executable if available or failure == "spawn" else None)

    launch = background.subprocess.Popen
    def probe(args, **kwargs):
        if not available and failure == "spawn":
            raise OSError("local synthetic start fails")
        event = {"kind": "event", "version": 1, "id": "fixture", "source": "local-device",
                 "subject": "physical-memory", "type": "recovered", "time": stamp.isoformat(),
                 "facts": {"usage_percent": 40, "threshold_percent": 80}}
        return launch([args[0], "-c", f"print({json.dumps(event)!r})"], **kwargs)

    monkeypatch.setattr(background.subprocess, "Popen", probe)
    steps = [
        {"kind": "tool", "name": "configure_background_task",
         "args": {"name": "内存监控", "delivery": "notification",
                  "observation": "physical_memory", "threshold": 80}},
        {"kind": "text", "text": "已登记监控。"},
    ]

    emitted = []
    def open_app():
        app = Service(external_store.path.parent, lambda *args: emitted.append(args),
                      vault, defer_polling=True)
        app.discovery.changed = lambda: None
        return app

    with FakeProvider("openai", steps) as provider:
        app = open_app()
        try:
            app.trust.grant(0, {entry["id"]: entry["version"] for entry in app.trust.snapshot()["capabilities"]})
            app.handlers["provider.save"](
                config={"name": "回环", "api": "openai", "base_url": provider.base_url,
                        "models": [{"id": "fake"}]}, key="fixture-key", active_model="fake",
            )
            source = app.handlers["chat.send"](text="持续监控内存，使用率超80%告诉我。")["id"]
            task = f"task-{source}"
            app.background.tick()
            before = app.handlers["background.get"](id=task)
            assert before["first_sample"]["state"] == "失败"
            assert "PowerShell" in before["first_sample"]["reason"]
            assert before["due"] == original.isoformat()
            failed = [item["id"] for item in before["runs"]]
            assert len(failed) == (1 if failure == "spawn" else 0)
            with app.store.connect() as db:
                reserved = db.execute("SELECT first_run FROM background_setup WHERE source=?", (source,)).fetchone()[0]

            app.close()
            app = open_app()
            assert app.handlers["background.get"](id=task)["first_sample"] == before["first_sample"]
            stamp += timedelta(minutes=1)
            available = True
            app.background.tick()
            active = app.background.running.get(task)
            if active:
                active[0].join(5)
                assert not active[0].is_alive()

            after = app.handlers["background.get"](id=task)
            assert after["first_sample"] == {"state": "完成", "reason": None}
            assert [item["id"] for item in after["runs"]] == [reserved, *failed]
            assert all(item["scheduled"] == original.isoformat() for item in after["runs"])
            assert [r["state"] for r in after["runs"]] == ["完成"] + ["失败"] * len(failed)
            assert after["due"] == (stamp + timedelta(minutes=1)).isoformat()
            assert after["observations"][0]["facts"]["usage_percent"] == 40
            assert not any(name == "reminder" for name, *_ in emitted)
        finally:
            app.close()


def test_once_plan_with_failed_launch_survives_stop_and_resume(external_store, vault, monkeypatch):
    from yunyi_core.service import Service

    at = datetime(2026, 12, 20, 2, tzinfo=timezone.utc)
    stamp = at - timedelta(seconds=30)
    monkeypatch.setattr(background, "now", lambda: stamp)
    monkeypatch.setattr(background, "check_script", lambda _: None)
    monkeypatch.setattr(background.shutil, "which", lambda _: sys.executable)
    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    real_launch = background.subprocess.Popen
    launches = []

    def launch(args, **kwargs):
        if stamp == at:
            raise OSError("fixture launcher unavailable")
        launches.append(stamp)
        return real_launch([args[0], "-c", "print('{\"kind\":\"silent\"}')"], **kwargs)

    monkeypatch.setattr(background.subprocess, "Popen", launch)
    app = Service(external_store.path.parent, lambda *_: None, vault, defer_polling=True)
    try:
        app.trust.grant(0, {item["id"]: item["version"] for item in app.trust.snapshot()["capabilities"]})
        id = "once-recover"
        directory = app.background.directory(id)
        directory.mkdir(parents=True)
        (directory / "fixture.ps1").write_text("# fixture", encoding="utf-8")
        saved = app.handlers["background.save"](
            id=id, name="一次性任务", script="fixture.ps1",
            schedule={"kind": "once", "at": at.isoformat()},
        )
        stamp = at
        app.background.tick()
        get = app.handlers["background.get"]
        action = app.handlers["background.action"]
        assert get(id=id)["runs"][0]["state"] == "失败"
        assert get(id=id)["due"] == at.isoformat()
        stopped = action(id=id, action="stop", revision=saved["revision"])
        assert stopped["due"] is None
        stamp += timedelta(minutes=1)
        app.background.tick()
        assert not launches
        restored = action(id=id, action="resume", revision=stopped["revision"])
        assert restored["due"] == at.isoformat()
        app.background.tick()
        active = app.background.running.get(id)
        if active:
            active[0].join(5)
            assert not active[0].is_alive()
        app.background.tick()
        after = get(id=id)
        assert launches == [stamp]
        assert after["due"] is None
        assert [(r["state"], r["scheduled"]) for r in after["runs"]] == [
            ("完成", at.isoformat()), ("失败", at.isoformat()),
        ]
    finally:
        app.close()


def test_resuming_already_enabled_task_keeps_active_result_and_next_time(
    external_store, vault, monkeypatch,
):
    from yunyi_core.service import Service

    stamp = datetime(2026, 12, 20, 2, tzinfo=timezone.utc)
    monkeypatch.setattr(background, "now", lambda: stamp)
    monkeypatch.setattr(background, "check_script", lambda _: None)
    monkeypatch.setattr(background.shutil, "which", lambda _: sys.executable)
    entered, release = Event(), Event()
    real_launch = background.subprocess.Popen
    output = json.dumps({"kind": "conversation", "text": "真实采样已完成", "source": "夹具", "key": "sample"})

    def launch(args, **kwargs):
        process = real_launch([args[0], "-c", f"print({output!r})"], **kwargs)
        communicate = process.communicate

        def collect(timeout):
            entered.set()
            if not release.wait(5):
                raise RuntimeError("fixture run not released")
            return communicate(timeout=timeout)

        process.communicate = collect
        return process

    monkeypatch.setattr(background.subprocess, "Popen", launch)
    app = Service(external_store.path.parent, lambda *_: None, vault, defer_polling=True)
    try:
        app.trust.grant(0, {entry["id"]: entry["version"] for entry in app.trust.snapshot()["capabilities"]})
        id = "already-enabled"
        folder = app.background.directory(id)
        folder.mkdir(parents=True)
        (folder / "v1.ps1").write_text("# synthetic fixture", encoding="utf-8")
        action = app.handlers["background.action"]
        saved = app.handlers["background.save"](
            id=id, name="已启用的监控", script="v1.ps1", schedule={"kind": "interval", "seconds": 60},
        )
        action(id=id, action="run", revision=saved["revision"])
        active = app.background.running[id][0]
        assert entered.wait(5)
        stamp += timedelta(seconds=15)
        same = action(id=id, action="resume", revision=saved["revision"])
        release.set()
        active.join(5)
        assert not active.is_alive()

        after = app.handlers["background.get"](id=id)
        assert after["runs"][0]["state"] == "完成"
        assert same["revision"] == saved["revision"]
        assert after["due"] == saved["due"]
        with app.store.connect() as db:
            assert db.execute("SELECT COUNT(*) FROM message WHERE body='真实采样已完成'").fetchone()[0] == 1
        with pytest.raises(UserError, match="已变化"):
            action(id=id, action="resume", revision=saved["revision"] - 1)
        paused = action(id=id, action="pause", revision=saved["revision"])
        assert paused["state"] == "暂停" and paused["due"] is None
        resumed = action(id=id, action="resume", revision=paused["revision"])
        assert resumed["due"] == (stamp + timedelta(seconds=60)).isoformat()
    finally:
        release.set()
        app.close()
