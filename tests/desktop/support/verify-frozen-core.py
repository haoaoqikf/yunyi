"""Exercise the frozen executable, not a source-code substitute, in a fresh data directory."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import queue
import re
import sqlite3
import subprocess
import sys
import tempfile
from threading import Thread
from time import monotonic, sleep
from uuid import uuid4

import httpx

# Only the external model response is controlled; transport/SDK/core are real.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "packages/core/tests"))
from fixtures.fake_provider import FakeProvider


def wait_for(callback, timeout=45):
    until = monotonic() + timeout
    while monotonic() < until:
        try:
            result = callback()
            if result:
                return result
        except (OSError, ValueError, httpx.HTTPError):
            pass
        sleep(.15)
    raise RuntimeError("frozen role startup/response timed out")


def packet(method, params=None):
    return {"version": 1, "kind": "request", "id": uuid4().hex,
            "method": method, "params": params or {}}


def verify(executable: Path, *, models: bool, live: bool):
    with tempfile.TemporaryDirectory(prefix="yunyi-frozen-check-") as temporary:
        root = Path(temporary)
        data, work = root / "data", root / "work"
        data.mkdir()
        work.mkdir()
        (work / "fixture.txt").write_text("frozen-core-271", encoding="utf-8")
        children = []
        excluded = {"opencode_go_api_key", "yunyi_data_dir", "no_proxy"}
        if not live:
            excluded.update(("http_proxy", "https_proxy", "all_proxy"))
        environment = {k: v for k, v in os.environ.items() if k.lower() not in excluded}
        environment["NO_PROXY"] = "localhost,127.0.0.1"
        environment["PYINSTALLER_RESET_ENVIRONMENT"] = "1"

        def spawn(role):
            path = root / f"{role}-{len(children)}.log"
            log = path.open("wb")
            child = subprocess.Popen(
                [str(executable), "--role", role, "--data-dir", str(data)], env=environment,
                stdin=subprocess.PIPE if role == "client" else subprocess.DEVNULL,
                stdout=subprocess.PIPE if role == "client" else log, stderr=log)
            children.append((child, log, path))
            return child

        with httpx.Client(trust_env=False, timeout=120) as http:
            descriptor_file = data / "runtime/server.json"

            def health():
                descriptor = json.loads(descriptor_file.read_text(encoding="utf-8"))
                base = f"http://127.0.0.1:{descriptor['port']}"
                headers = {"Authorization": "Bearer " + descriptor["client_token"]}
                response = http.get(base + "/v1/health", headers=headers, timeout=1)
                return (base, headers, response.json()) if response.is_success else None

            def rpc(method, params=None):
                response = http.post(base + "/v1/rpc", headers=headers, json=packet(method, params))
                response.raise_for_status()
                result = response.json()
                if "error" in result:
                    raise RuntimeError(result["error"])
                return result["result"]

            try:
                server = spawn("server")
                base, headers, first = wait_for(health)
                assert not first["worker"]["online"]
                worker = spawn("worker")
                wait_for(lambda: health()[2]["worker"]["online"])
                client = spawn("client")
                messages = queue.Queue()

                def reader():
                    for line in client.stdout:
                        messages.put(line)
                    messages.put(None)

                Thread(target=reader, daemon=True).start()
                request = packet("status")
                client.stdin.write((json.dumps(request) + "\n").encode())
                client.stdin.flush()
                until = monotonic() + 30
                while monotonic() < until:
                    line = messages.get(timeout=max(.1, until - monotonic()))
                    if line is None:
                        raise RuntimeError("frozen client stopped without a response")
                    item = json.loads(line)
                    if item.get("id") == request["id"]:
                        assert item["result"]["roles"]["worker"]["online"]
                        break
                else:
                    raise RuntimeError("frozen client did not receive status")
                client.stdin.close()
                assert client.wait(timeout=10) == 0
                assert server.poll() is None and worker.poll() is None
                assert rpc("status")["roles"]["worker"]["online"]

                page = http.get(base + "/web/")
                page.raise_for_status()
                assert 'name="yunyi-client" content="web"' in page.text
                assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', page.text)
                assert assets
                for asset in assets:
                    file = http.get(base + asset)
                    assert file.is_success and file.content
                ticket = http.post(base + "/v1/web/ticket", headers=headers)
                ticket.raise_for_status()
                code = ticket.json()["url"].split("#ticket=")[1]
                origin = {"Origin": base, "X-Yunyi-Web": "1"}
                assert http.post(base + "/web/session", headers=origin, json={"ticket": code}).is_success
                snapshot = http.post(base + "/web/rpc", headers=origin, json=packet("timeline"))
                assert snapshot.is_success and "result" in snapshot.json()
                print("Frozen Server + Worker + Client + Web assets/session passed.", flush=True)
                if models or live:
                    rpc("workspace.configure", {"path": str(work)})
                    from yunyi_core.execution_trust import CAPABILITIES
                    from yunyi_core.storage import save_setting
                    with sqlite3.connect(data / "yunyi.sqlite3") as db:
                        save_setting(db, "execution_trust", {"revision": 1,
                                     "granted": {k: v[0] for k, v in CAPABILITIES.items()}})
                if models:
                    for api in ("openai", "anthropic"):
                        steps = [{"kind": "tool", "name": "read_file", "args": {"path": "fixture.txt"}},
                                 {"kind": "text", "text": "frozen-core-271"}]
                        if api == "openai":
                            steps += [{"kind": "tool", "name": "write_file",
                                       "args": {"path": "result.txt", "content": "frozen-write-271"}},
                                      {"kind": "text", "text": "frozen-write-271"}]
                        else:
                            steps += [{"kind": "tool", "name": "shell" if os.name == "nt" else "run_command",
                                       "args": {"command": "Write-Output 'frozen-shell-271'" if os.name == "nt"
                                                else "printf frozen-shell-271"}},
                                      {"kind": "text", "text": "frozen-shell-271"}]
                        with FakeProvider(api, steps) as provider:
                            pid = rpc("provider.save", {"config":
                                {"name": "Frozen " + api, "api": api, "base_url": provider.base_url,
                                 "models": [{"id": "fake", "context_window": 262144}]},
                                "key": "fixture-key", "active_model": "fake"})["id"]
                            try:
                                question = f"({api}) 请读取 fixture.txt，仅报告其内容，不联网，不修改文件。"
                                rpc("chat.send", {"text": question})
                                timeline = rpc("timeline")["messages"]
                                user = next(m for m in timeline if m["role"] == "用户" and m["body"] == question)
                                assert any("frozen-core-271" in m["body"] for m in timeline
                                           if m.get("reply_to") == user["id"])
                                assert provider.requests
                                extra = ("在测试目录新建 result.txt 并写入 frozen-write-271，不联网。" if api == "openai"
                                         else ("实际在本机执行 PowerShell 命令 Write-Output 'frozen-shell-271'，只报告结果，不联网。"
                                               if os.name == "nt" else "实际调用本机终端执行 printf frozen-shell-271，只报告结果，不联网。"))
                                rpc("chat.send", {"text": extra})
                                if api == "openai":
                                    assert (work / "result.txt").read_text(encoding="utf-8") == "frozen-write-271"
                            finally:
                                rpc("provider.delete", {"id": pid})
                    with sqlite3.connect(data / "yunyi.sqlite3") as db:
                        assert db.execute("SELECT count(*) FROM role_job WHERE operation='workspace.read_bytes' "
                                          "AND state='completed'").fetchone()[0] >= 2
                        for operation in ("workspace.write_bytes", "workspace.run"):
                            assert db.execute("SELECT count(*) FROM role_job WHERE operation=? AND state='completed'",
                                              (operation,)).fetchone()[0] >= 1
                    print("Frozen OpenAI-compatible + Anthropic SDK and Worker read/write/shell passed.", flush=True)
                if live:
                    key = os.environ["OPENCODE_GO_API_KEY"]
                    pid = rpc("provider.save", {"config": {"name": "Live acceptance", "api": "openai",
                        "base_url": "https://opencode.ai/inference/go/openai/v1",
                        "models": [{"id": "deepseek-v4.1-flash", "context_window": 262144}]},
                        "key": key, "active_model": "deepseek-v4.1-flash"})["id"]
                    try:
                        question = "仅用本地工具读取 fixture.txt 并只报告标识，不联网搜索，不修改文件。"
                        rpc("chat.send", {"text": question})
                        timeline = rpc("timeline")["messages"]
                        user = next(m for m in timeline if m["role"] == "用户" and m["body"] == question)
                        replies = [m["body"] for m in timeline if m.get("reply_to") == user["id"]]
                        if not any("frozen-core-271" in text for text in replies):
                            evidence = " ".join(replies)
                            diagnostic = re.search(r"HTTP\s+[45]\d\d|ModelAuthenticationError", evidence)
                            raise RuntimeError("Live DeepSeek did not return the controlled file marker"
                                               + (f" ({diagnostic.group(0)})" if diagnostic else ""))
                        print("Frozen live DeepSeek passed.", flush=True)
                    finally:
                        rpc("provider.delete", {"id": pid})
                for role, child in (("worker", worker), ("server", server)):
                    http.post(base + "/v1/control/" + role, headers=headers).raise_for_status()
                    assert child.wait(timeout=20) == 0
            finally:
                for child, log, path in reversed(children):
                    if child.poll() is None:
                        child.terminate()
                        try:
                            child.wait(timeout=10)
                        except subprocess.TimeoutExpired:
                            child.kill()
                            child.wait()
                    log.close()
                    if child.returncode not in (0, None):
                        print(f"{path.name}: exit {child.returncode}", file=sys.stderr)
                        # Logs can contain private diagnostics. Do not print them
                        # for live acceptance; the controlled test can be inspected.
                        if not live:
                            print(path.read_text(encoding="utf-8", errors="replace")[-3000:], file=sys.stderr)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable", type=Path)
    parser.add_argument("--models", action="store_true")
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    verify(args.executable.resolve(strict=True), models=args.models, live=args.live)
