"""Local-only bootstrap and process lifecycle shared by the three roles.

The descriptor is a credential, not application state. Only the current OS
user may access it. Never put tokens in argv, logs, the model, or the UI.
"""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time

ROLE_VERSION = 1
HOST = "127.0.0.1"


def runtime_directory(data: Path) -> Path:
    directory = data / "runtime"
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    if directory.is_symlink() or directory.is_junction() or not directory.is_dir():
        raise RuntimeError("运行目录无效。")
    if os.name == "nt":
        # A private ACL is necessary even for a loopback-only listener. Put the
        # descriptor and lock files below the current user's protected folder.
        import win32api
        import win32con
        import win32security
        token = win32security.OpenProcessToken(win32api.GetCurrentProcess(), win32con.TOKEN_QUERY)
        try:
            sid = win32security.GetTokenInformation(token, win32security.TokenUser)[0]
        finally:
            token.Close()
        acl = win32security.ACL()
        inherit = 0x01 | 0x02  # OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE
        acl.AddAccessAllowedAceEx(win32security.ACL_REVISION, inherit, 0x1F01FF, sid)
        win32security.SetNamedSecurityInfo(str(directory), win32security.SE_FILE_OBJECT,
            win32security.DACL_SECURITY_INFORMATION | win32security.PROTECTED_DACL_SECURITY_INFORMATION,
            None, None, acl, None)
    else:
        if directory.stat().st_uid != os.getuid():
            raise RuntimeError("运行目录所有者不匹配。")
        directory.chmod(0o700)
    return directory


@contextmanager
def exclusive_role(directory: Path, name: str):
    """OS releases the lock even if a process crashes."""
    path = directory / (name + ".lock")
    with path.open("a+b") as lock:
        lock.seek(0, os.SEEK_END)
        if not lock.tell():
            lock.write(b"0")
            lock.flush()
        lock.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            yield False
            return
        try:
            yield True
        finally:
            if os.name == "nt":
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(lock, fcntl.LOCK_UN)


def write_descriptor(directory: Path, port: int):
    descriptor = {"version": ROLE_VERSION, "port": port, "epoch": secrets.token_hex(16),
                  "client_token": secrets.token_urlsafe(32), "worker_token": secrets.token_urlsafe(32)}
    tmp = directory / ("server." + secrets.token_hex(8) + ".tmp")
    fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(descriptor, f)
    os.replace(tmp, directory / "server.json")
    return descriptor


def read_descriptor(directory: Path):
    try:
        value = json.loads((directory / "server.json").read_text(encoding="utf-8"))
        if (value["version"] != ROLE_VERSION or not 1 <= value["port"] <= 65535
                or not all(isinstance(value[k], str) and len(value[k]) >= 32
                           for k in ("epoch", "client_token", "worker_token"))):
            return None
        return value
    except (OSError, ValueError, KeyError, TypeError):
        return None


def endpoint(descriptor):
    return f"http://{HOST}:{descriptor['port']}"


def auth(descriptor, role):
    return {"Authorization": "Bearer " + descriptor[role + "_token"]}


def child_command(role, data):
    prefix = [sys.executable] if getattr(sys, "frozen", False) else [sys.executable, "-m", "yunyi_core"]
    return [*prefix, "--role", role, "--data-dir", str(data)]


def launch_role(role, data):
    flags = (subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP) if os.name == "nt" else 0
    # In particular do not inherit the Tauri bridge's stdin/stdout handles.
    env = os.environ.copy()
    if getattr(sys, "frozen", False):
        env["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
    subprocess.Popen(child_command(role, data), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                     stderr=subprocess.DEVNULL, creationflags=flags, start_new_session=os.name != "nt",
                     close_fds=True, env=env)


def ready_server(directory, timeout=1):
    import httpx
    value = read_descriptor(directory)
    if value is not None:
        try:
            with httpx.Client(trust_env=False, timeout=timeout) as http:
                result = http.get(endpoint(value) + "/v1/health", headers=auth(value, "client"))
                if result.status_code == 200 and result.json().get("epoch") == value["epoch"]:
                    return value
        except (httpx.HTTPError, ValueError):
            pass
    return None


def ensure_server(data, directory):
    if value := ready_server(directory):
        return value
    launch_role("server", data)
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        if value := ready_server(directory):
            return value
        time.sleep(.25)
    raise RuntimeError("云仪服务端未能启动。请检查独立服务进程。")
