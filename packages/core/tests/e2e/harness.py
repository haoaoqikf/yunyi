"""L1 端到端驱动：真实核心子进程、真实 HTTP 假供应商与临时数据目录。

与 `test_stdio.py` 的区别：这里保持进程存活，按行读写请求与事件，并允许在场景
中途重启或强杀核心，用来覆盖流式、中断恢复、权限、压缩与配置这些跨请求行为。

数据目录、凭据命名空间与工作目录都由本模块创建并在场景结束时清理；不接触
`%LOCALAPPDATA%` 下的日常数据。
"""

from __future__ import annotations

import json
import os
import sqlite3
import subprocess
import sys
import threading
import uuid
from contextlib import contextmanager
from pathlib import Path
from time import monotonic, sleep

from fixtures.fake_provider import FakeProvider
from yunyi_core.providers import Vault
from yunyi_core.storage import Store, save_setting, setting

BOOT_TIMEOUT = 120.0
DEFAULT_TIMEOUT = 60.0


class CoreError(RuntimeError):
    """核心返回错误应答，或进程在等待期间退出。"""


class CoreProcess:
    """按行驱动的核心进程；请求按 id 配对，事件按到达顺序保存。"""

    def __init__(self, data_dir, *, executable=None):
        self.data_dir = Path(data_dir)
        self.command = [str(executable)] if executable else [
            sys.executable, "-X", "utf8", "-m", "yunyi_core",
        ]
        self.process = None
        self.events = []          # [(name, data)]
        self.responses = {}
        self.stderr = []
        self._condition = threading.Condition()
        self._write_lock = threading.Lock()
        self._stdout_thread = None
        self._stderr_thread = None

    # ---- 生命周期 ----

    def start(self):
        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        self.process = subprocess.Popen(
            [*self.command, "--data-dir", str(self.data_dir)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            bufsize=1,
            env=env,
        )
        # 打包程序的 Windows 启动诊断可能使用系统编码，协议 stdout 仍严格按 UTF-8 解码。
        self.process.stderr.reconfigure(errors="replace")
        self._stdout_thread = threading.Thread(target=self._read_stdout, daemon=True)
        self._stderr_thread = threading.Thread(target=self._read_stderr, daemon=True)
        self._stdout_thread.start()
        self._stderr_thread.start()
        self.wait_event("ready", timeout=BOOT_TIMEOUT)
        return self

    def stop(self, timeout=15.0):
        if self.process is None:
            return
        process = self.process
        self.process = None
        try:
            if process.stdin is not None:
                process.stdin.close()
        except OSError:
            pass
        try:
            process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=timeout)

    def kill(self):
        """模拟崩溃：不发送退出信号，直接终止进程。"""
        process = self.process
        self.process = None
        if process is None:
            return
        process.kill()
        process.wait(timeout=15)
        # 读线程会自然结束；等它们收尾，避免把旧事件带进下一次启动。
        for thread in (self._stdout_thread, self._stderr_thread):
            if thread is not None:
                thread.join(timeout=5)
        with self._condition:
            self.events = []
            self.responses = {}

    @property
    def alive(self):
        return self.process is not None and self.process.poll() is None

    # ---- 读取 ----

    def _read_stdout(self):
        process = self.process
        for line in process.stdout:
            line = line.strip()
            if not line:
                continue
            try:
                message = json.loads(line)
            except ValueError:
                continue
            with self._condition:
                if message.get("kind") == "event":
                    self.events.append((message.get("name"), message.get("data")))
                elif message.get("kind") == "response":
                    self.responses[message.get("id")] = message
                self._condition.notify_all()

    def _read_stderr(self):
        process = self.process
        for line in process.stderr:
            self.stderr.append(line.rstrip())
            del self.stderr[:-200]

    def _tail(self):
        return "\n".join(self.stderr[-30:])

    # ---- 请求 ----

    def submit(self, method, params=None):
        request_id = "e2e-" + uuid.uuid4().hex
        frame = {"version": 1, "kind": "request", "id": request_id,
                 "method": method, "params": params or {}}
        if not self.alive:
            raise CoreError("核心进程未运行：" + self._tail())
        with self._write_lock:
            self.process.stdin.write(json.dumps(frame, ensure_ascii=False) + "\n")
            self.process.stdin.flush()
        return request_id

    def wait_response(self, request_id, timeout=DEFAULT_TIMEOUT):
        deadline = monotonic() + timeout
        with self._condition:
            while request_id not in self.responses:
                remaining = deadline - monotonic()
                if remaining <= 0:
                    raise CoreError(
                        f"等待核心应答超时（{request_id}）；stderr：\n" + self._tail()
                    )
                if not self.alive:
                    raise CoreError("核心进程已退出；stderr：\n" + self._tail())
                self._condition.wait(min(remaining, 0.5))
            message = self.responses.pop(request_id)
        if "error" in message:
            raise CoreError(message["error"])
        return message.get("result", {})

    def request(self, method, params=None, timeout=DEFAULT_TIMEOUT):
        return self.wait_response(self.submit(method, params), timeout)

    # ---- 事件 ----

    def wait_event(self, name, predicate=None, timeout=DEFAULT_TIMEOUT, start=0):
        """返回 (data, 下一个起点)；`start` 用于同一场景内连续等待多个同类事件。"""
        deadline = monotonic() + timeout
        with self._condition:
            index = start
            while True:
                while index < len(self.events):
                    event_name, data = self.events[index]
                    index += 1
                    if event_name == name and (predicate is None or predicate(data)):
                        return data, index
                remaining = deadline - monotonic()
                if remaining <= 0:
                    raise CoreError(
                        f"等待事件 {name} 超时；stderr：\n" + self._tail()
                    )
                if not self.alive:
                    raise CoreError("核心进程已退出；stderr：\n" + self._tail())
                self._condition.wait(min(remaining, 0.5))

    def named(self, name):
        with self._condition:
            return [data for event_name, data in self.events if event_name == name]


class Harness:
    """场景侧入口：请求、时间线、数据库与假供应商的便捷封装。"""

    def __init__(self, core, provider, vault, provider_id, work, data_dir):
        self.core = core
        self.provider = provider
        self.vault = vault
        self.provider_id = provider_id
        self.work = work
        self.data_dir = data_dir
        self.db_path = data_dir / "yunyi.sqlite3"

    # ---- 协议便捷方法 ----

    def chat(self, text, **params):
        return self.core.request("chat.send", {"text": text, **params})

    def timeline(self, at=None):
        return self.core.request("timeline", {} if at is None else {"at": at})

    def act(self, surface, action, **extra):
        params = {"id": surface["id"], "action": action,
                  "revision": surface.get("revision"), **extra}
        return self.core.request("surface.act", params)

    def surfaces(self, kind=None):
        items = self.timeline().get("surfaces") or []
        return [item for item in items if kind is None or item["kind"] == kind]

    def surface(self, kind, *, pending=True):
        for item in self.surfaces(kind):
            if not pending or item["phase"] == "pending":
                return item
        raise AssertionError(f"没有找到 {kind} 实例：{self.surfaces()}")

    def message(self, message_id):
        for row in self.timeline()["messages"]:
            if row["id"] == message_id:
                return row
        raise AssertionError(f"时间线中没有消息 {message_id}")

    def reply_to(self, question_id):
        replies = [row for row in self.timeline()["messages"]
                   if row.get("reply_to") == question_id]
        assert replies, f"问题 {question_id} 还没有回答"
        return replies[-1]

    # ---- 数据库 ----

    def rows(self, sql, *args):
        with sqlite3.connect(self.db_path, timeout=15) as db:
            db.row_factory = sqlite3.Row
            return db.execute(sql, args).fetchall()

    def scalar(self, sql, *args):
        with sqlite3.connect(self.db_path, timeout=15) as db:
            return db.execute(sql, args).fetchone()[0]

    def execute(self, sql, *args):
        """只在核心启动前或停止后使用，避免与核心写入竞争。"""
        with sqlite3.connect(self.db_path, timeout=15) as db:
            db.execute(sql, args)
            db.commit()

    def insert(self, sql, *args):
        """预置数据用：返回新行编号，同样只在核心启动前使用。"""
        with sqlite3.connect(self.db_path, timeout=15) as db:
            cursor = db.execute(sql, args)
            db.commit()
            return cursor.lastrowid

    # ---- 假供应商 ----

    def steps(self, *steps):
        self.provider.steps.extend(steps)

    # ---- 等待业务状态 ----

    def wait_for(self, predicate, timeout=DEFAULT_TIMEOUT, message="条件未满足"):
        deadline = monotonic() + timeout
        while True:
            try:
                value = predicate()
            except (AssertionError, CoreError, sqlite3.Error):
                value = None
            if value:
                return value
            if monotonic() >= deadline:
                raise AssertionError(message)
            sleep(0.05)

    def wait_status(self, message_id, status, timeout=DEFAULT_TIMEOUT):
        return self.wait_for(
            lambda: (row := self.message(message_id))["status"] == status and row,
            timeout=timeout,
            message=f"消息 {message_id} 未进入「{status}」：{self.message(message_id)}",
        )


def _namespace(store):
    with store.connect() as db:
        db.execute(
            "INSERT OR IGNORE INTO settings(name,value) VALUES ('vault',json_quote(?))",
            (str(uuid.uuid4()),),
        )
        return "yunyi/" + setting(db, "vault")


def provision(store, base_url, *, api="openai", window=262144):
    """写入供应商、默认模型与凭据，使真实核心进程可以直接调用假供应商。"""
    vault = Vault(_namespace(store))
    provider_id = "e2e-" + uuid.uuid4().hex
    with store.connect() as db:
        db.execute(
            "INSERT INTO provider VALUES (?,?,?,?,?)",
            (provider_id, "E2E 假供应商", api, base_url,
             json.dumps([{"id": "fake", "context_window": window}])),
        )
        save_setting(db, "model", {"id": provider_id, "model": "fake"})
    vault.put(provider_id, "e2e-key")
    return vault, provider_id


@contextmanager
def running(tmp_path, *, api="openai", window=262144, steps=(), prepare=None,
            workspace=False):
    """启动一套隔离的核心端到端环境。

    `prepare` 在核心启动前拿到 Harness，用于预置历史消息或事项；`workspace`
    为真时预先写入本地工作目录，供文件与终端工具场景使用。
    """
    provider = FakeProvider(api, list(steps))
    provider.__enter__()
    data_dir = Path(tmp_path) / "data"
    store = Store(data_dir)
    vault, provider_id = provision(store, provider.base_url, api=api, window=window)
    work = Path(tmp_path) / "work"
    work.mkdir(parents=True, exist_ok=True)
    if workspace:
        with store.connect() as db:
            save_setting(db, "workspace", str(work))
    core = CoreProcess(data_dir)
    harness = Harness(core, provider, vault, provider_id, work, data_dir)
    try:
        if prepare is not None:
            prepare(harness)
        core.start()
        yield harness
    finally:
        core.stop()
        # 临时命名空间里的凭据随场景结束删除，避免留在日常凭据管理器里。
        for name in ("github",):
            try:
                vault.put(name, "")
            except Exception:  # noqa: BLE001 - 清理失败不掩盖场景结果
                pass
        try:
            vault.put(provider_id, "")
        except Exception:  # noqa: BLE001
            pass
        provider.__exit__(None, None, None)
