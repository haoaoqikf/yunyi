"""Pinned releases from the official ACP Registry. Never run registry-supplied commands."""

import hashlib
import json
import os
from pathlib import Path
import platform
import re
import time
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Lock
from zipfile import ZipFile

import httpx

from .errors import UserError

REGISTRY = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json"
# Windows launch uses managed Node if needed: the Registry's stable Codex entry is npm-only.
CATALOG = {
    "claude": ("Claude Code", "claude-acp", "@agentclientprotocol/claude-agent-acp", "0.118.1"),
    "codex": ("Codex", "codex-acp", "@agentclientprotocol/codex-acp", "2.16.1"),
}
NODE = "node-v24.24.0-win-x64"
NODE_DIGEST = "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
ENV = ("PATH", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA",
       "SystemRoot", "WINDIR", "ComSpec", "PATHEXT", "TEMP", "TMP", "LANG", "LC_ALL",
       "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY")
_SHARED = {"claude": ("CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN"),
           "codex": ("CODEX_HOME", "CODEX_API_KEY")}
_LABEL = r"(?:Claude\s*Code|Claude|Codex)"
_NAMED = re.compile(rf"^(?:请\s*)?(?:这次\s*)?(?:让|用|请|交给|委托给)\s*({_LABEL})\s*[：:，,]?\s*(.+)$", re.I)
_DEFAULT = re.compile(rf"^(?:请)?(?:以后|今后)\s*(?:编程任务|代码任务)?\s*默认(?:用|使用|交给|设为)\s*({_LABEL})[。！!]?$", re.I)


def named_agent(name):
    return "codex" if name.casefold() == "codex" else "claude"


def default_command(text):
    match = _DEFAULT.fullmatch(text.strip())
    return named_agent(match[1]) if match else None


_DEFAULT_STATUS = re.compile(r"(?:请)?(?:(?:现在|目前)?默认(?:用|使用)(?:哪个|哪一个)(?:编程)?执行器|查看(?:当前)?默认(?:编程)?执行器)")
_DEFAULT_CLEAR = re.compile(r"(?:请)?(?:清除|取消)(?:当前)?默认(?:编程)?执行器")


def default_preference(text):
    value = text.strip().rstrip("。！？?!")
    if (executor := default_command(value)) is not None:
        return "set", executor
    if _DEFAULT_STATUS.fullmatch(value):
        return "status", ""
    if _DEFAULT_CLEAR.fullmatch(value):
        return "clear", ""
    return None


def explicit_request(text):
    value = text.strip()
    match = _NAMED.fullmatch(value)
    if match and not re.match(r"^(?:是什么|怎么样|能吗|怎么接入|如何配置|有什么)", match[2]):
        if re.search(r"分析|检查|修复|修改|重构|审查|核对|开发|测试|阅读|编写|实现|整理|查看|看看|处理|做|改", match[2]):
            return named_agent(match[1]), match[2].strip()
    return None


def explicit_agent(text):
    if request := explicit_request(text):
        return request[0]
    match = re.fullmatch(rf"(?:请)?把[^，。！？?'‘“”\n]+(?:交给|委托给)\s*({_LABEL})(?:做|处理|继续)?[。！!]?", text.strip(), re.I)
    return named_agent(match[1]) if match else None


def clean_env(agent=None):
    allowed = {key.casefold() for key in ENV + _SHARED.get(agent, ())}
    return {key: val for key, val in os.environ.items() if key.casefold() in allowed}


def _path_dirs():
    # An empty or relative PATH component can resolve arbitrary code in the project.
    return [Path(part) for entry in os.get_exec_path() if (part := entry.strip('"')) and Path(part).is_absolute()]


def _asset(url, path, expected):
    digest = hashlib.sha256()
    total = 0
    deadline = time.monotonic() + 110
    with httpx.stream("GET", url, follow_redirects=False, timeout=25.0) as stream:
        stream.raise_for_status()
        with path.open("wb") as file:
            for chunk in stream.iter_bytes():
                total += len(chunk)
                if time.monotonic() > deadline:
                    raise UserError("下载运行环境超时，未安装。")
                if total > 80_000_000:
                    raise UserError("运行环境下载超出大小限制。")
                digest.update(chunk)
                file.write(chunk)
    if digest.hexdigest() != expected:
        raise UserError("运行环境校验失败，未安装。")


def _unpack_runtime(archive, destination):
    import stat
    from pathlib import PurePosixPath

    with ZipFile(archive) as file:
        seen = set()
        total = 0
        for info in file.infolist():
            relative = PurePosixPath(info.filename)
            if (not relative.parts or relative.parts[0] != NODE or ".." in relative.parts or "\\" in info.filename
                    or any(":" in part for part in relative.parts) or stat.S_ISLNK(info.external_attr >> 16)):
                raise UserError("运行环境压缩包格式异常。")
            target = destination.joinpath(*relative.parts)
            key = str(target).casefold()
            if key in seen:
                raise UserError("运行环境压缩包含重复文件。")
            seen.add(key)
            total += info.file_size
            if total > 200_000_000 or len(seen) > 15000:
                raise UserError("运行环境解压超出大小限制。")
            if info.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with file.open(info) as source, target.open("xb") as output:
                    shutil.copyfileobj(source, output)


class AdapterCatalog:
    def __init__(self, base):
        self.root = base / "acp-adapters"
        self.lock = Lock()

    def supports_managed_node(self):
        return os.name == "nt" and platform.machine().lower() in {"amd64", "x86_64"}

    def _node(self):
        name = "node.exe" if os.name == "nt" else "node"
        runtime = self.root / NODE / name
        if runtime.is_file():
            return runtime.resolve()
        return next((path.resolve() for directory in _path_dirs()
                     if (path := directory / name).is_file()), None)

    def _package(self, executor):
        return CATALOG[executor][2]

    def _managed_package(self, executor):
        return self.root / executor / "node_modules" / self._package(executor)

    def _global_paths(self, node):
        if os.name == "nt":
            appdata = os.environ.get("APPDATA")
            if appdata and Path(appdata).is_absolute():
                yield Path(appdata) / "npm" / "node_modules"
            yield node.parent / "node_modules"
        else:
            yield node.parent.parent / "lib" / "node_modules"
        for directory in _path_dirs():
            yield directory / "node_modules"

    def _entry(self, folder, executor, version=None):
        # The app only accepts the published package identity and its expected entry point.
        try:
            manifest = folder / "package.json"
            if manifest.stat().st_size > 128_000:
                return None
            data = json.loads(manifest.read_text("utf-8"))
            if not isinstance(data, dict) or data.get("name") != self._package(executor):
                return None
            if version is not None and data.get("version") != version:
                return None
            script = folder / "dist" / "index.js"
            if script.resolve().is_relative_to(folder.resolve()) and script.is_file():
                return str(script.resolve())
        except (OSError, ValueError, RecursionError):
            pass
        return None

    def resolve(self, executor, manual=None):
        if executor == "claude" and manual:
            return (manual, ())
        node = self._node()
        if node:
            if script := self._entry(self._managed_package(executor), executor, CATALOG[executor][3]):
                return (str(node), (script,))
            for parent in self._global_paths(node):
                if script := self._entry(parent / self._package(executor), executor):
                    return (str(node), (script,))
        # Direct executables are supported; scripts/shims are not run through a shell.
        for directory in _path_dirs():
            for name in (("claude-agent-acp", "claude-code-acp") if executor == "claude" else ("codex-acp",)):
                if os.name == "nt":
                    name += ".exe"
                path = directory / name
                if path.is_file() and os.access(path, os.X_OK):
                    return (str(path.resolve()), ())
        return None

    def _runtime(self, temp):
        if (node := self._node()) and self._npm(node):
            return node
        if not self.supports_managed_node():
            raise UserError("未找到可用的 Node.js 和 npm。请安装 Node.js LTS 后重试。")
        archive = temp / "node.zip"
        _asset(f"https://nodejs.org/dist/v24.24.0/{NODE}.zip", archive, NODE_DIGEST)
        _unpack_runtime(archive, temp)
        node = temp / NODE / "node.exe"
        if not node.is_file() or not self._npm(node):
            raise UserError("运行环境不完整，未安装。")
        target = self.root / NODE
        if not target.exists():
            (temp / NODE).replace(target)
        node = target / "node.exe"
        if not node.is_file() or not self._npm(node):
            raise UserError("缓存运行环境已损坏，请清除后重试。")
        return node

    @staticmethod
    def _npm(node):
        for candidate in (node.parent / "node_modules/npm/bin/npm-cli.js",
                          node.parent.parent / "lib/node_modules/npm/bin/npm-cli.js"):
            if candidate.is_file():
                return candidate.resolve()
        return None

    @staticmethod
    def _published(executor):
        """Read the official stable index on demand. Only the audited pin is executable."""
        _, id, pkg, version = CATALOG[executor]
        pin = f"{pkg}@{version}"
        try:
            with httpx.stream("GET", REGISTRY, follow_redirects=False, timeout=4.0) as response:
                response.raise_for_status()
                raw = bytearray()
                for chunk in response.iter_bytes():
                    raw.extend(chunk)
                    if len(raw) > 1_500_000:
                        return pin
            data = json.loads(raw)
            rows = data.get("agents", ()) if isinstance(data, dict) else ()
            if isinstance(rows, list):
                for row in rows:
                    if not isinstance(row, dict) or row.get("id") != id:
                        continue
                    dist = row.get("distribution")
                    npm = dist.get("npx") if isinstance(dist, dict) else None
                    if isinstance(npm, dict) and npm.get("package") == pin:
                        return npm["package"]
        except (httpx.HTTPError, ImportError, ValueError, RecursionError):
            pass
        return pin

    def install(self, executor, manual=None):
        if executor not in CATALOG:
            raise UserError("请选择支持的执行器。")
        if not self.lock.acquire(blocking=False):
            raise UserError("另一个执行器正在安装。")
        try:
            if self.resolve(executor, manual):
                return
            self.root.mkdir(parents=True, exist_ok=True)
            with TemporaryDirectory(dir=self.root) as workspace:
                temp = Path(workspace)
                node = self._runtime(temp)
                node_entry = self._npm(node)
                if node_entry is None:
                    raise UserError("找不到 npm。")
                package = self._published(executor)
                prefix = temp / "adapter"
                prefix.mkdir()
                npmrc = temp / "user.npmrc"
                globalrc = temp / "global.npmrc"
                npmrc.touch()
                globalrc.touch()
                env = clean_env()
                env["NODE_USE_SYSTEM_CA"] = "1"  # Node 24 uses the OS trust store in addition to built-in roots.
                env["PATH"] = os.pathsep.join([str(node.parent), *(str(p) for p in _path_dirs())])
                subprocess.run(
                    [str(node), str(node_entry), "install", "--prefix", str(prefix), "--cache", str(self.root / "npm-cache"),
                     "--userconfig", str(npmrc), "--globalconfig", str(globalrc), "--registry", "https://registry.npmjs.org/",
                     "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", "--save-exact", package],
                    cwd=temp, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    check=True, timeout=240, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                if not self._entry(prefix / "node_modules" / self._package(executor), executor, CATALOG[executor][3]):
                    raise UserError("未找到已核对版本的执行器入口。")
                target = self.root / executor
                if target.exists():
                    raise UserError("已有执行器缓存异常，请先移除缓存再重试。")
                prefix.replace(target)
        except (httpx.HTTPError, ImportError, OSError, ValueError, subprocess.SubprocessError, RuntimeError) as exc:
            raise UserError("安装失败。请检查网络或运行环境后重试，云仪没有切换默认执行器。") from exc
        finally:
            self.lock.release()
