"""测试专用核心入口：生产代码不包含本机文件服务器或桌面探针的例外。"""

import argparse
import json
import os
from pathlib import Path
import sys
from types import ModuleType
from urllib.request import ProxyHandler, build_opener

if sys.platform != "win32":
    class UnavailableWindowsAPI(ModuleType):
        def __getattr__(self, name):
            if name.startswith("__"):
                raise AttributeError(name)
            raise RuntimeError("此浏览器验收不执行 Windows 进程 API")

    for module in ("win32api", "win32con", "win32job"):
        sys.modules[module] = UnavailableWindowsAPI(module)

from yunyi_core import file_delivery, service
from yunyi_core.agent import runtime, tools
from yunyi_core.__main__ import main


class FixtureVault:
    """假供应商凭据，不接触用户 Windows 凭据。"""
    def __init__(self, _namespace):
        pass

    def get(self, key):
        return "fixture-not-a-secret" if key == "delivery-test" else None


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--discovery", action="store_true")
    parser.add_argument("--suggestions", action="store_true")
    args = parser.parse_args()
    data = args.data_dir.resolve(strict=True)
    assert data.parent.name.startswith("yunyi-delivery-")
    for key in list(os.environ):
        if key.lower() in {"all_proxy", "http_proxy", "https_proxy", "no_proxy"}:
            os.environ.pop(key, None)
    os.environ["NO_PROXY"] = "127.0.0.1,localhost"
    fixture = json.loads((data / "delivery-fixture.json").read_text(encoding="utf-8"))
    expected = fixture["pdf"]
    from urllib.parse import urlsplit
    parsed = urlsplit(expected)
    assert parsed.scheme == "http" and parsed.hostname == "127.0.0.1" and parsed.path == "/delivery.pdf"
    target = data / "downloads"

    def fixture_download(url, *, name=None):
        # 只替换外部输入；目录分配、写文件、防覆盖和资源登记仍走真实业务代码。
        assert url == expected
        with build_opener(ProxyHandler({})).open(url, timeout=5) as response:
            assert response.url == expected and response.headers.get_content_type() == "application/pdf"
            body = response.read(1025)
        assert body.startswith(b"%PDF-") and len(body) <= 1024
        return file_delivery.DownloadedFile(name or "delivery.pdf", body, "application/pdf")

    reveal_native = service.Service._reveal_delivery

    def reveal(path):
        directory = Path(path).parent.resolve(strict=True)
        assert directory == target.resolve(strict=True)
        if os.environ.get("YUNYI_E2E_NATIVE_REVEAL") == "1":
            reveal_native(path)
        (data / "revealed.json").write_text(json.dumps(str(directory)), encoding="utf-8")

    service.Vault = FixtureVault
    tools.fetch_download = fixture_download
    file_delivery.default_download_directory = lambda: target
    service.Service._reveal_delivery = staticmethod(reveal)
    if sys.platform != "win32":
        from pydantic_ai.capabilities import LocalWorkspace
        runtime.WindowsWorkspace = LocalWorkspace
    if args.discovery:
        from yunyi_core import discovery
        official_collector = discovery.collector
        loopback = f"http://127.0.0.1:{parsed.port}/releases"

        def release_fixture(repo):
            assert repo == "thesysdev/openui"
            return official_collector(repo).replace(
                "https://api.github.com/repos/thesysdev/openui/releases?per_page=12", loopback
            )

        discovery.collector = release_fixture
        if sys.platform != "win32":
            fixture_bin = data / "fixture-bin"
            fixture_bin.mkdir()
            shell = fixture_bin / "pwsh"
            shell.write_text("#!" + sys.executable + "\n" + '''
import json
from pathlib import Path
import sys
from urllib.request import urlopen

if "-Command" in sys.argv:
    assert endpoint in sys.stdin.buffer.read().decode("utf-8")
elif "-File" in sys.argv:
    script = Path(sys.argv[-1]).read_text(encoding="utf-8-sig")
    assert endpoint in script
    with urlopen(endpoint, timeout=5) as response:
        rows = json.load(response)
    items = [{"tag": x["tag_name"], "title": x["name"][:140], "body": x["body"][:1250],
              "published": x["published_at"]} for x in rows if not x["draft"] and not x["prerelease"]]
    print(json.dumps({"kind": "project-releases", "version": 1, "items": items}, ensure_ascii=False))
else:
    raise SystemExit(1)
'''.replace("import json", f"import json\nendpoint = {loopback!r}", 1), encoding="utf-8")
            shell.chmod(0o700)
            os.environ["PATH"] = str(fixture_bin) + os.pathsep + os.environ["PATH"]
    if args.suggestions:
        readings = iter((64, 68))

        async def fixture_specs():
            return json.dumps({"memory_usage_percent": next(readings)})

        tools.query_computer_specs = fixture_specs
        if sys.platform != "win32":
            # Linux 以专用子进程替代这一只读 PowerShell 夹具。核心仍走真实调度、
            # 进程启动、stdout、校验、SQLite、通知与暂停路径。
            fixture_bin = data / "fixture-bin"
            fixture_bin.mkdir()
            shell = fixture_bin / "pwsh"
            shell.write_text("#!" + sys.executable + "\n" + """from pathlib import Path
import sys
expected = {script!r}
if "-Command" in sys.argv:
    assert sys.stdin.buffer.read().decode("utf-8") == expected
elif "-File" in sys.argv:
    script = Path(sys.argv[-1])
    assert script.read_text(encoding="utf-8-sig") == expected
    sys.stdout.buffer.write(script.with_name("sample.json").read_bytes())
else:
    raise SystemExit(1)
""".format(script=fixture["watch_script"]), encoding="utf-8")
            shell.chmod(0o700)
            os.environ["PATH"] = str(fixture_bin) + os.pathsep + os.environ["PATH"]
    sys.argv = [sys.argv[0], "--data-dir", str(data)]
    main()
