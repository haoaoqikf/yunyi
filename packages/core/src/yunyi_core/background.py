"""运行登记在用户数据目录中的通用 PowerShell 任务。"""

import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import RLock, Thread
from uuid import uuid4
from zoneinfo import ZoneInfo

from keyring.errors import KeyringError

from . import discovery, observation
from .agent.capabilities import background_capability, use_capability
from .background_protocol import release_rows
from .background_samples import BackgroundSetupError
from .errors import UserError
from .execution_trust import CAPABILITIES, TRUST_SETTING
from .storage import message, setting

log = logging.getLogger(__name__)
TASK_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
ONCE_TIME = re.compile(
    r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d{1,6})?)?"
    r"(?:Z|[+-](?:[01]\d|2[0-3])(?::?[0-5]\d)?)",
    re.ASCII,
)
DEFAULT_MEMORY_INTERVAL_SECONDS = 60
DAILY_GRACE = timedelta(hours=2)


_SETUP_VIEW = """SELECT s.task,s.source,s.revision,s.first_run,s.start_error,
       t.state,t.revision AS current_revision,t.schedule,r.state AS run_state,r.diagnostic
    FROM background_setup s JOIN background_task t ON t.id=s.task
    LEFT JOIN background_run r ON r.id=s.first_run
"""


def _first_sample(row):
    if not row or not row["first_run"]:
        return None
    reason = row["start_error"] or row["diagnostic"]
    state = row["run_state"]
    if row["start_error"]:
        state = "失败"
    elif not state and (row["state"] != "启用" or row["current_revision"] != row["revision"]):
        state, reason = "未执行", "任务已暂停、停止或有新版本。"
    return {"state": state or "待采样", "reason": reason}


def is_within_git_checkout(path):
    """普通仓库有 .git/HEAD，worktree 与 submodule 则有 .git 指针文件。"""
    return any(
        (marker := parent / ".git").is_file() or (marker / "HEAD").is_file()
        for parent in (path, *path.parents)
    )


def now():
    return datetime.now(timezone.utc)


def _daily_slot(schedule, stamp):
    local = stamp.astimezone(ZoneInfo(schedule["zone"]))
    hour, minute = map(int, schedule["time"].split(":"))
    return local.replace(hour=hour, minute=minute, second=0, microsecond=0, fold=0)


def _latest_daily_time(schedule, stamp):
    due = _daily_slot(schedule, stamp)
    if due.astimezone(timezone.utc) > stamp:
        due -= timedelta(days=1)
    return due.astimezone(timezone.utc)


def next_time(schedule, stamp):
    kind = schedule["kind"]
    if kind == "interval":
        return stamp + timedelta(seconds=schedule["seconds"])
    if kind == "once":
        return None
    due = _daily_slot(schedule, stamp)
    if due.astimezone(timezone.utc) <= stamp:
        due += timedelta(days=1)
    return due.astimezone(timezone.utc)


def check_script(code):
    shell = shutil.which("pwsh") or shutil.which("powershell")
    if not shell:
        raise UserError("找不到 PowerShell。")
    command = (
        "[Console]::InputEncoding=[Text.Encoding]::UTF8;"
        "$tokens=$errors=$null;"
        "[void][Management.Automation.Language.Parser]::ParseInput("
        "[Console]::In.ReadToEnd(),[ref]$tokens,[ref]$errors);"
        "if($errors.Count){exit 1}"
    )
    try:
        result = subprocess.run(
            [shell, "-NoProfile", "-NonInteractive", "-Command", command],
            input=code.encode("utf-8"), capture_output=True, timeout=10,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
    except subprocess.TimeoutExpired:
        raise UserError("PowerShell 脚本语法检查超时。") from None
    except OSError:
        raise UserError("无法启动 PowerShell 检查脚本。") from None
    if result.returncode:
        raise UserError("PowerShell 脚本语法检查失败。")


def validate_schedule(schedule):
    if not isinstance(schedule, dict):
        raise UserError("请指定有效的计划。")
    kind = schedule.get("kind")
    try:
        if kind == "interval" and type(schedule["seconds"]) is int and 30 <= schedule["seconds"] <= 86400:
            return {"kind": kind, "seconds": schedule["seconds"]}
        if kind == "daily" and re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", schedule["time"]):
            ZoneInfo(schedule["zone"])
            return {"kind": kind, "time": schedule["time"], "zone": schedule["zone"]}
        if kind == "once":
            stamp = schedule["at"]
            # fromisoformat normalizes malformed offsets such as +00:99.
            if ONCE_TIME.fullmatch(stamp):
                date = datetime.fromisoformat(stamp)
                return {"kind": kind, "at": date.astimezone(timezone.utc).isoformat()}
    except (KeyError, ValueError, TypeError, OverflowError):
        pass
    raise UserError("计划需要带时区的指定时间、每日时间，或 30 至 86400 秒的间隔。")


class BackgroundTasks:
    def __init__(self, store, trust, vault, emit, wake):
        self.store, self.trust, self.emit, self.wake = store, trust, emit, wake
        self.vault = vault
        self.worker_broker = None
        self.root = store.path.parent.resolve() / "tasks"
        self.lock = RLock()
        self.running = {}
        self.failures = {}
        self.closed = False
        with store.connect() as db:
            db.execute("UPDATE background_run SET state='中断',finished=CURRENT_TIMESTAMP WHERE state='运行中'")

    def directory(self, id):
        if not isinstance(id, str) or not TASK_ID.fullmatch(id):
            raise UserError("任务标识只能包含小写字母、数字和连字符。")
        return self.root / id

    def entry(self, id, script):
        folder = self.directory(id)
        if not isinstance(script, str) or Path(script).is_absolute():
            raise UserError("请输入相对于任务目录的脚本入口。")
        path = (folder / script).resolve()
        if (folder.resolve() != folder or self.root.resolve() != self.root
                or not path.is_relative_to(folder) or path.suffix.lower() != ".ps1" or not path.is_file()
                or path.stat().st_size > 500000):
            raise UserError("任务入口须为任务目录内的 PowerShell 脚本。")
        if is_within_git_checkout(path):
            raise UserError("请将后台脚本放在 Git 仓库之外。")
        return path

    def setup_result(self, source):
        with self.store.connect() as db:
            row = db.execute(_SETUP_VIEW + "WHERE s.source=?", (source,)).fetchone()
            if not row:
                return None
            return {"id": row["task"], "revision": row["current_revision"],
                    "state": row["state"], "registered": True, "schedule": json.loads(row["schedule"]),
                    "first_sample": _first_sample(row)}

    def configure(self, source, name, code, schedule, timeout, delivery,
                  *, target=None, revision=None, first_sample=False):
        """在同一问题内确定唯一提交；写入版本但仅在数据库事务成功后启用。"""
        if type(source) is not int or source < 1:
            raise BackgroundSetupError("创建任务失败：缺少原请求。")
        with self.lock:
            if existing := self.setup_result(source):
                return existing
            if not self.trust.permits("background"):
                raise BackgroundSetupError("登记任务失败：后台执行授权已撤回。")
            if (target is None) != (revision is None):
                raise BackgroundSetupError("修改任务需要任务 ID 和当前版本。")
            if not isinstance(code, str) or not code.strip() or len(code) > 100000:
                raise BackgroundSetupError("检查脚本失败：脚本为空或过长。")
            if not isinstance(name, str) or not name.strip() or len(name) > 120:
                raise BackgroundSetupError("检查计划失败：请输入有效的任务名称。")
            try:
                validate_schedule(schedule)
                if type(timeout) is not int or not 1 <= timeout <= 3600 or delivery not in {
                    "silent", "conversation", "notification",
                }:
                    raise UserError("请检查超时和投递方式。")
            except UserError as exc:
                raise BackgroundSetupError(f"检查计划失败：{exc}") from None

            id = target if target is not None else f"task-{source}"
            with self.store.connect() as db:
                existing = db.execute("SELECT id,revision FROM background_task WHERE id=?", (id,)).fetchone()
                if target is not None and (not existing or existing["revision"] != revision or id in self.running):
                    raise BackgroundSetupError("登记任务失败：任务不存在、版本已变化或正在运行。")
                if target is None and existing:
                    raise BackgroundSetupError("登记任务失败：任务标识已被占用。")
            try:
                folder = self.directory(id)
                if folder.resolve() != folder or is_within_git_checkout(folder):
                    raise UserError("任务目录不安全。")
                folder.mkdir(parents=True, exist_ok=True)
                content = code.encode("utf-8-sig")
                filename = f"script-{hashlib.sha256(content).hexdigest()}.ps1"
                script_path = folder / filename
                if script_path.resolve() != script_path:
                    raise UserError("脚本文件不是安全的本地文件。")
                if script_path.exists():
                    if not script_path.is_file() or script_path.stat().st_size != len(content) or script_path.read_bytes() != content:
                        raise UserError("脚本版本文件内容不匹配。")
                else:
                    # 原子提交版本文件，避免一次中断留下无法重试的半截文件。
                    temp = folder / f".stage-{uuid4().hex}"
                    try:
                        with temp.open("xb") as out:
                            out.write(content)
                        temp.replace(script_path)
                    finally:
                        temp.unlink(missing_ok=True)
            except (OSError, UnicodeError, UserError) as exc:
                reason = str(exc) if isinstance(exc, UserError) else "无法保存脚本到任务目录。"
                raise BackgroundSetupError(f"写入脚本失败：{reason}") from None

            run = uuid4().hex if first_sample else None

            def associate(db):
                db.execute("INSERT INTO background_setup(source,task,revision,first_run) VALUES (?,?,?,?)",
                           (source, id, 1 if revision is None else revision + 1, run))

            try:
                self._save(id, name, filename, schedule, timeout, delivery, revision, source,
                           associate=associate, first_sample=first_sample)
            except UserError as exc:
                raise BackgroundSetupError(f"登记任务失败：{exc}") from None
            except (OSError, UnicodeError):
                raise BackgroundSetupError("登记任务失败：无法读取已保存的脚本。") from None
            return self.setup_result(source)

    def save(self, id, name, script, schedule, timeout=120, delivery="conversation", revision=None, source=None):
        return self._save(id, name, script, schedule, timeout, delivery, revision, source)

    def _save(self, id, name, script, schedule, timeout, delivery, revision, source, *, associate=None, first_sample=False):
        authorization = self.trust.snapshot()
        if authorization["granted"].get("background") != CAPABILITIES["background"][0]:
            raise UserError("登记后台任务需要全局授权。")
        script_path = self.entry(id, script)
        content = script_path.read_bytes()
        check_script(content.decode("utf-8-sig"))
        digest = hashlib.sha256(content).hexdigest()
        schedule = validate_schedule(schedule)
        if not isinstance(name, str) or not name.strip() or len(name) > 120:
            raise UserError("请输入有效的任务名称。")
        if type(timeout) is not int or not 1 <= timeout <= 3600 or delivery not in {"silent", "conversation", "notification"}:
            raise UserError("请检查超时和投递方式。")
        stamp = now()
        due = schedule.get("at") if schedule["kind"] == "once" else next_time(schedule, stamp).isoformat()
        if first_sample:
            due = stamp.isoformat()
        with self.lock, self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if setting(db, TRUST_SETTING, {}).get("revision") != authorization["revision"]:
                raise UserError("授权已变化，请重新检查。")
            prior = db.execute("SELECT revision,state FROM background_task WHERE id=?", (id,)).fetchone()
            if prior and (revision != prior["revision"] or id in self.running):
                raise UserError("任务已变化或正在运行，请重新查看任务。")
            if prior is None and revision is not None:
                raise UserError("任务不存在。")
            db.execute(
                """INSERT INTO background_task(id,name,script,digest,schedule,timeout,delivery,source,due,state,revision)
                   VALUES (?,?,?,?,?,?,?,?,?, '启用',1)
                   ON CONFLICT(id) DO UPDATE SET name=excluded.name,script=excluded.script,digest=excluded.digest,
                     schedule=excluded.schedule,timeout=excluded.timeout,delivery=excluded.delivery,
                     last_missed=CASE WHEN background_task.schedule=excluded.schedule THEN background_task.last_missed END,
                     due=excluded.due,revision=background_task.revision+1""",
                (id, name.strip(), script, digest, json.dumps(schedule), timeout, delivery, source, due),
            )
            if associate:
                associate(db)
            if source is not None:
                asked = db.execute("SELECT body FROM message WHERE id=? AND role='用户'", (source,)).fetchone()
                if asked:
                    use_capability(db, background_capability(asked["body"]))
        self.failures.pop(id, None)
        self.wake.set()
        self.emit("timeline", {})
        return self.get(id)

    def get(self, id=None):
        blocked = not self.trust.permits("background")
        with self.store.connect() as db:
            if id is None:
                recent = {entry["task"]: _first_sample(entry) for entry in db.execute(
                    _SETUP_VIEW + "WHERE s.revision=(SELECT MAX(a.revision) FROM background_setup a WHERE a.task=s.task)"
                )}
                rows = db.execute("""SELECT t.*,r.id AS latest_run,r.state AS latest_state,
                    r.started AS latest_started,r.finished AS latest_finished
                    FROM background_task t
                    LEFT JOIN background_run r ON r.rowid=(
                        SELECT x.rowid FROM background_run x WHERE x.task=t.id ORDER BY x.rowid DESC LIMIT 1)
                    ORDER BY t.id""")
                return {"items": [self._view(row, blocked, recent.get(row["id"])) for row in rows]}
            row = db.execute("SELECT * FROM background_task WHERE id=?", (id,)).fetchone()
            if not row:
                raise UserError("任务不存在。")
            runs = db.execute("SELECT * FROM background_run WHERE task=? ORDER BY rowid DESC LIMIT 20", (id,))
            latest = db.execute(_SETUP_VIEW + "WHERE s.task=? ORDER BY s.revision DESC LIMIT 1", (id,)).fetchone()
            return {**self._view(row, blocked, _first_sample(latest)), "runs": [dict(run) for run in runs],
                    "observations": observation.recent(db, id)}

    def _view(self, row, blocked, first_sample):
        view = {key: row[key] for key in row.keys() if key != "digest" and not key.startswith("latest_")}
        if "latest_run" in row.keys() and row["latest_run"]:
            view["last_run"] = {"id": row["latest_run"], **{
                key: row[f"latest_{key}"] for key in ("state", "started", "finished")
            }}
        return {**view, "schedule": json.loads(row["schedule"]),
                "due": row["due"] if row["state"] == "启用" else None,
                "blocked": blocked, "first_sample": first_sample,
                "error": self.failures.get(row["id"], (None, None))[1]}

    def action(self, id, action, revision):
        with self.lock:
            row = self.get(id)
            if row["revision"] != revision:
                raise UserError("任务已变化，请重新查看。")
            if action == "run":
                if row["state"] != "启用":
                    raise UserError("只有启用的后台任务可以立即运行。")
                self._start(row, manual=True)
            elif action in {"pause", "resume", "stop"}:
                if action == "resume" and row["state"] == "启用":
                    # Redundant resume must retain both the next slot and the
                    # revision that a currently executing run will deliver against.
                    return row
                state = {"pause": "暂停", "resume": "启用", "stop": "已停止"}[action]
                due = None
                with self.store.connect() as db:
                    schedule = row["schedule"]
                    if (action == "resume" and schedule["kind"] == "once" and db.execute(
                        """SELECT 1 FROM background_delivery d JOIN message q ON q.id=?
                           WHERE d.task=? AND d.message IS NOT NULL
                           AND json_extract(q.detail,'$.local_reminder')=1""",
                        (row["source"], id),
                    ).fetchone()):
                        raise UserError("这条一次性提醒已完成，不会重复运行。")
                    if schedule["kind"] == "once":
                        # 保留尚未执行的一次性时刻。任务状态控制能否运行和是否展示下次时间；
                        # 单凭失败的运行记录无法区分进程已执行与从未启动。
                        due = db.execute("SELECT due FROM background_task WHERE id=?", (id,)).fetchone()["due"]
                        if action == "resume" and due is None:
                            # 旧版本暂停时清除了 due，使用已登记的调度运行区分是否已执行。
                            at = schedule["at"]
                            if not db.execute(
                                "SELECT 1 FROM background_run WHERE task=? AND scheduled=? LIMIT 1", (id, at),
                            ).fetchone():
                                due = at
                    elif action == "resume":
                        due = next_time(schedule, now()).isoformat()
                    db.execute("UPDATE background_task SET state=?,due=?,revision=revision+1 WHERE id=?", (state, due, id))
                if action != "resume" and id in self.running:
                    self.running[id][1]()
            else:
                raise UserError("未知的任务动作。")
        self.wake.set()
        return self.get(id)

    def stop_run(self, task, run):
        if not isinstance(task, str) or not isinstance(run, str):
            raise UserError("停止后台执行需要有效的任务和运行编号。")
        with self.lock:
            active = self.running.get(task)
            if active is None or active[2] != run:
                return {"requested": False}
            active[1]()
        return {"requested": True}

    def tick(self):
        if not self.trust.permits("background"):
            return
        stamp = now()
        with self.lock, self.store.connect() as db:
            rows = db.execute(
                "SELECT * FROM background_task WHERE state='启用' AND due<=? ORDER BY due", (stamp.isoformat(),)
            ).fetchall()
        missed_changed = False
        for row in rows:
            with self.lock:
                if self.closed or row["id"] in self.running:
                    continue
                current = self.get(row["id"])
                if current["revision"] != row["revision"] or current["due"] != row["due"]:
                    continue
                due = datetime.fromisoformat(row["due"])
                if current["schedule"]["kind"] == "daily" and not self._pending_sample(current):
                    cutoff = stamp - DAILY_GRACE - timedelta(microseconds=1)
                    latest = next_time(current["schedule"], cutoff)
                    missed = _latest_daily_time(current["schedule"], cutoff)
                    skipped = missed.isoformat() if missed >= due else current["last_missed"]
                    if latest > stamp:
                        with self.store.connect() as db:
                            db.execute("UPDATE background_task SET due=?,last_missed=? WHERE id=?",
                                       (latest.isoformat(), skipped, row["id"]))
                        missed_changed = True
                        continue
                    if skipped != current["last_missed"]:
                        with self.store.connect() as db:
                            db.execute("UPDATE background_task SET last_missed=? WHERE id=?", (skipped, row["id"]))
                        missed_changed = True
                    current["due"] = latest.isoformat()
                if len(self.running) >= 2:
                    continue
                failure = self.failures.get(row["id"])
                if failure and failure[0] > stamp:
                    continue
                try:
                    self._start(current)
                except (UserError, OSError) as exc:
                    reason = str(exc) if isinstance(exc, UserError) else "PowerShell 无法启动"
                    self.failures[row["id"]] = (stamp + timedelta(seconds=60), reason)
                    sample = self._pending_sample(current)
                    if sample:
                        with self.store.connect() as db:
                            db.execute("UPDATE background_setup SET start_error=? WHERE first_run=?", (reason, sample))
                    log.warning("后台任务 %s 暂时无法启动", row["id"])
                    self.emit("timeline", {})
        if missed_changed:
            self.emit("timeline", {})

    def _pending_sample(self, row):
        with self.store.connect() as db:
            pending = db.execute("""SELECT first_run FROM background_setup s
                WHERE task=? AND revision=? AND first_run IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM background_run WHERE id=s.first_run)""",
                (row["id"], row["revision"])).fetchone()
        return pending["first_run"] if pending else None

    def _start(self, row, manual=False):
        id = row["id"]
        if self.worker_broker is not None and not self.worker_broker.status()["online"]:
            raise UserError("本地执行节点离线，后台任务等待连接。")
        if self.closed or id in self.running or len(self.running) >= 2:
            raise UserError("后台任务正在运行或执行名额已满。")
        with self.store.connect() as db:
            digest = db.execute("SELECT digest FROM background_task WHERE id=?", (id,)).fetchone()[0]
        run = (None if manual else self._pending_sample(row)) or uuid4().hex
        stamp = now()
        due = next_time(row["schedule"], stamp)
        process = None
        cancelled = False
        secret = None
        trust_revision = None

        def terminate_process():
            if process and self.worker_broker is not None:
                try:
                    process.kill_tree()
                except Exception:
                    log.warning("节点停止结果待核实")
                return
            if process and process.poll() is None:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)],
                                   capture_output=True, timeout=5, creationflags=subprocess.CREATE_NO_WINDOW)
                if process.poll() is None:
                    process.kill()

        def cancel():
            nonlocal cancelled
            cancelled = True
            terminate_process()

        def launch(_):
            nonlocal process, secret, trust_revision
            trust_revision = self.trust.snapshot()["revision"]
            path = self.entry(id, row["script"])
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise UserError("脚本内容已变化，请验证后重新登记。")
            shell = shutil.which("pwsh") or shutil.which("powershell")
            if shell is None:
                raise UserError("找不到 PowerShell。")
            with self.store.connect() as db:
                db.execute("INSERT INTO background_run(id,task,state,scheduled) VALUES (?,?,'运行中',?)",
                           (run, id, stamp.isoformat() if manual else row["due"]))
                if not manual:
                    # The reserved first sample now has a real run record.
                    # A previous pre-launch error is no longer authoritative.
                    db.execute("UPDATE background_setup SET start_error=NULL WHERE first_run=? AND start_error IS NOT NULL",
                               (run,))
                    db.execute("UPDATE background_task SET due=? WHERE id=?", (due.isoformat() if due else None, id))
            try:
                secret = self.vault.get(f"task_secret:{id}")
            except (KeyringError, OSError):
                reason = "暂时无法读取后台任务凭据。"
                self._settle(row, run, "失败", None, diagnostic=reason, retry_slot=not manual)
                raise UserError(reason) from None
            env = os.environ.copy()
            env.pop("YUNYI_TASK_SECRET", None)
            if secret:
                env["YUNYI_TASK_SECRET"] = secret
            try:
                argv = [shell, "-NoProfile", "-NonInteractive", "-File", str(path)]
                if self.worker_broker is not None:
                    from .remote_execution import RemoteProcess
                    process = RemoteProcess(self.worker_broker, argv, self.directory(id), env)
                else:
                    process = subprocess.Popen(argv, cwd=self.directory(id), env=env,
                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
            except (OSError, UserError):
                # A Worker may have accepted the launch before the connection
                # failed. Only the original local Popen failure proves no
                # process started; never re-dispatch the same remote slot.
                remote = self.worker_broker is not None
                diagnostic = ("节点启动结果待核实，当前执行期未重新派发。" if remote else "无法启动 PowerShell。")
                self._settle(row, run, "失败", None, diagnostic=diagnostic,
                             retry_slot=not manual and not remote)
                raise
            return process

        operation, _ = self.trust.start("background", launch, cancel, task=id)
        # A confirmed manual launch supersedes the visible error but does
        # not expedite the pending automatic retry of the same slot.
        prior_failure = self.failures.get(id)
        if manual and prior_failure is not None:
            self.failures[id] = (prior_failure[0], None)
        else:
            self.failures.pop(id, None)

        def collect():
            state, result, diagnostic = "失败", None, None
            try:
                stdout, _ = process.communicate(timeout=row["timeout"])
                if cancelled:
                    state = "已停止"
                elif process.returncode == 0 and len(stdout) <= 65536:
                    output = stdout.decode("utf-8-sig")
                    if secret and secret in output:
                        raise ValueError("credential in task output")
                    result = self._validate_result(json.loads(output))
                    state = "完成" if result["kind"] != "failed" else "失败"
                    if state == "失败":
                        diagnostic = "脚本报告采集失败。"
                elif process.returncode != 0:
                    diagnostic = f"PowerShell 退出码为 {process.returncode}。"
                else:
                    diagnostic = "脚本输出超过允许大小。"
            except subprocess.TimeoutExpired:
                state, diagnostic = "超时", "脚本运行超过任务超时限制。"
                try:
                    terminate_process()
                    process.communicate(timeout=5)
                except (OSError, subprocess.SubprocessError):
                    log.warning("后台任务 %s 超时后停止状态待核实", id)
            except (ValueError, UnicodeError, OSError):
                result, diagnostic = None, "脚本没有返回可校验的 UTF-8 JSON 结果。"
            finally:
                try:
                    # A stop can arrive after the process exits but while its
                    # output is being decoded. Serialize the final check with
                    # stopping a particular run as well as stopping its plan.
                    with self.lock:
                        if cancelled:
                            state, result, diagnostic = "已停止", None, None
                        state = self._settle(row, run, state, result, trust_revision, diagnostic=diagnostic)
                finally:
                    self.trust.finish(operation, state)
                    with self.lock:
                        self.running.pop(id, None)
                    self.wake.set()

        thread = Thread(target=collect, daemon=True, name=f"background-{id}")
        self.running[id] = (thread, cancel, run)
        thread.start()

    @staticmethod
    def _validate_result(result):
        if not isinstance(result, dict):
            raise ValueError("invalid task result")
        if result.get("kind") == "project-releases":
            return release_rows(result)
        if result.get("kind") == "event":
            return observation.validate_event(result)
        if result.get("kind") not in ("silent", "conversation", "notification", "failed"):
            raise ValueError("invalid task result")
        if result["kind"] in {"conversation", "notification"} and not all(
            isinstance(result.get(field), str) and result[field].strip() and len(result[field]) <= limit
            for field, limit in (("text", 16000), ("key", 240), ("source", 2048))
        ):
            raise ValueError("invalid delivery")
        return result

    def _settle(self, row, run, state, result, trust_revision=None, *, diagnostic=None, retry_slot=False):
        alert = None
        with self.store.connect() as db:
            is_event = result is not None and result["kind"] == "event"
            is_discovery = result is not None and result["kind"] == "project-releases"
            if result is not None:
                # 普通消息、提醒、观察和发现统一与任务变更、撤权串行。
                db.execute("BEGIN IMMEDIATE")
                current = db.execute(
                    "SELECT state,revision FROM background_task WHERE id=?", (row["id"],),
                ).fetchone()
                authorization = setting(db, TRUST_SETTING, {})
                if (current is None or current["state"] != "启用" or current["revision"] != row["revision"]
                        or authorization.get("revision") != trust_revision):
                    state, result, diagnostic = "已停止", None, None
            db.execute("UPDATE background_run SET state=?,finished=CURRENT_TIMESTAMP,result=?,diagnostic=? WHERE id=?",
                       (state, json.dumps(result, ensure_ascii=False) if result is not None else None, diagnostic, run))
            if retry_slot:
                # 只有确定未启动进程才恢复同一期；已执行的脚本可能有副作用。
                db.execute("UPDATE background_task SET due=? WHERE id=? AND revision=? AND state='启用'",
                           (row["due"], row["id"], row["revision"]))
                # Preserve the failed run, but keep the first sample pending
                # for this same slot until a process actually starts.
                db.execute(
                    """UPDATE background_setup SET first_run=?,start_error=?
                       WHERE task=? AND revision=? AND first_run=?""",
                    (uuid4().hex, diagnostic, row["id"], row["revision"], run),
                )
            if state == "完成" and result and is_event:
                alert = observation.record(db, row, run, result)
                use_capability(db, "observe")
            elif state == "完成" and result and is_discovery:
                alert = discovery.record(db, row, run, result)
            elif state == "完成" and result and result["kind"] in {"conversation", "notification"} and row["delivery"] != "silent":
                db.execute(
                    "INSERT OR IGNORE INTO background_delivery(task,key) VALUES (?,?)",
                    (row["id"], result["key"]),
                )
                if db.execute("SELECT changes()").fetchone()[0]:
                    detail = {"background_task": row["id"], "source": result["source"], "run": run}
                    if db.execute("""SELECT 1 FROM message WHERE id=?
                                  AND json_extract(detail,'$.local_reminder')=1""", (row["source"],)).fetchone():
                        detail["local_reminder"] = True
                    mid = message(db, "云仪", result["text"], detail=detail)
                    db.execute("UPDATE background_delivery SET message=? WHERE task=? AND key=?",
                               (mid, row["id"], result["key"]))
                    if detail.get("local_reminder") and row["schedule"]["kind"] == "once":
                        # Literal reminders are spent when their one delivery is saved.
                        # Keep the run's genuine success and prevent manual relaunch.
                        db.execute("""UPDATE background_task SET state='已停止',due=NULL,revision=revision+1
                                      WHERE id=? AND revision=? AND state='启用'""",
                                   (row["id"], row["revision"]))
                    if row["delivery"] == result["kind"] == "notification":
                        alert = {"message": mid, "item": None, "text": result["text"][:200]}
        if alert:
            self.emit("reminder", alert)
        self.emit("timeline", {})
        return state

    def close(self):
        with self.lock:
            self.closed = True
            running = tuple(self.running.values())
        for _, cancel, _ in running:
            try:
                cancel()
            except (OSError, subprocess.SubprocessError):
                log.warning("后台任务进程未能及时停止")
        for thread, _, _ in running:
            thread.join(timeout=2)
