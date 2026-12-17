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
from local_fixture_network import install as protect_local_fixture


class FixtureVault:
    """假供应商凭据，不接触用户 Windows 凭据。"""
    def __init__(self, _namespace):
        self.keys = {"delivery-test": "fixture-not-a-secret"}

    def get(self, key):
        return self.keys.get(key)

    def put(self, key, value):
        if value:
            self.keys[key] = value
        else:
            self.keys.pop(key, None)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--discovery-value", action="store_true")
    parser.add_argument("--discovery", action="store_true")
    parser.add_argument("--global-surface", action="store_true")
    parser.add_argument("--ceo-review", action="store_true")
    parser.add_argument("--workbench", action="store_true")
    parser.add_argument("--parallel-chat", action="store_true")
    parser.add_argument("--progress", action="store_true")
    parser.add_argument("--suggestions", action="store_true")
    args = parser.parse_args()
    data = args.data_dir.resolve(strict=True)
    assert data.parent.name.startswith("yunyi-delivery-")
    protect_local_fixture()
    for key in list(os.environ):
        if key.lower() in {"all_proxy", "http_proxy", "https_proxy", "no_proxy"}:
            os.environ.pop(key, None)
    os.environ["NO_PROXY"] = "127.0.0.1,localhost"
    fixture = json.loads((data / "delivery-fixture.json").read_text(encoding="utf-8"))
    args.global_surface = args.global_surface or fixture.get("global_surface") is True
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
        if args.progress:
            from yunyi_core import background

            def check_progress_fixture(code):
                # Linux checks only the fixture; the hourly script is not executed.
                assert code.strip() == """Write-Output '{"kind":"silent"}'"""

            background.check_script = check_progress_fixture
    if args.global_surface:
        from shutil import move

        def fixture_trash(targets):
            # 核心必须实际通过可信确认才会到这里，操作仅限隔离夹具文件。
            if len(targets) != 1:
                raise OSError("确认只能处理单个测试文件")
            target = Path(targets[0]).resolve(strict=True)
            if target.parent != data / "work" or target.name not in {"cancel.txt", "approve.txt"}:
                raise OSError("确认目标越出验收目录")
            dest = data / "recycle"
            dest.mkdir(exist_ok=True)
            move(target, dest / target.name)
            with (data / "trash.log").open("a", encoding="utf-8") as out:
                out.write(target.name + "\n")

        tools.send2trash = fixture_trash

    if not (args.discovery or args.discovery_value or args.global_surface or args.ceo_review):
        from importlib import import_module

        class LocalDeliveryService(service.Service):
            def __init__(self, *args, **kwargs):
                # Outside the explicit discovery fixtures, keep the controlled
                # browser regressions local; do not start production RSS/search.
                super().__init__(*args, **kwargs, discovery_feeds=(), discovery_explore=False)

        service.Service = LocalDeliveryService
        import_module("yunyi_core.__main__").Service = LocalDeliveryService

    if args.discovery or args.discovery_value or args.global_surface or args.ceo_review:
        from datetime import datetime, timedelta, timezone
        from email.utils import format_datetime
        from xml.etree.ElementTree import Element, SubElement, tostring
        from yunyi_core.batch_identity import TAG
        from yunyi_core.discovery import Discovery
        from yunyi_core.discovery_feeds import Feed

        feeds = (
            Feed("示例浏览器官方博客", "https://example.test/feed", ("example.test",)),
            Feed("另一官方博客", "https://other.test/feed", ("other.test",)),
        )

        lifecycle = args.discovery_value and os.environ.get("YUNYI_DISCOVERY_FIXTURE") == "lifecycle"
        if lifecycle:
            def clock():
                path = data / "discovery-clock"
                return datetime.now(timezone.utc) + timedelta(seconds=int(path.read_text() if path.exists() else "0"))
            Discovery.now = staticmethod(clock)

        def feed_fixture(url):
            if args.global_surface or args.ceo_review:
                from time import monotonic, sleep
                (data / "feed-requested").touch()
                deadline = monotonic() + 45
                while not (data / "feed-ready").exists() and monotonic() < deadline:
                    sleep(.03)
                if not (data / "feed-ready").exists():
                    return b"<rss><channel/></rss>"
            feed_index = next(i for i, feed in enumerate(feeds) if url == feed.url)
            host = ("example.test", "other.test")[feed_index]
            root = Element("rss", {"version": "2.0"})
            channel = SubElement(root, "channel")
            SubElement(channel, "title").text = "测试用发布源"
            articles = [
                ("CSS compatibility improves in Chromium", "css-compat",
                 "Chromium adds CSS compatibility improvements for nested grids."),
                ("Battery recall bulletin", "battery", "A battery recall was announced."),
                ("First look at a new code review workflow", "first-look",
                 "The first release introduces a new code review workflow."),
                ("Build plan for public preview", "plan", "The plan is available."),
                ("Incremental bundling lands in Rivet", "incremental",
                 "Incremental bundling updates modules independently."),
                ("Incremental bundling compares cache strategies", "incremental-2", "A report examines build caching."),
                ("Benchmarks of incremental bundling on mobile", "incremental-3", "A report examines mobile builds."),
                ("Using incremental bundling with remote teams", "incremental-4", "A report examines shared workflows."),
                ("Browser isolation changes for desktop clients", "browser-isolation", "A browser process is isolated."),
            ]
            if lifecycle:
                if feed_index == 0:
                    with (data / "discovery-scans").open("a") as out:
                        out.write("scan\n")
                articles = []
                if (data / "discovery-stage").exists():
                    articles = [
                        ("CSS scrolling fix lands", "css-scroll",
                         "The patch fixes repeated jumps in embedded WebView content."),
                        ("CSS keyboard focus restored", "css-focus",
                         "The update fixes broken navigation in embedded WebView menus."),
                        ("Dagre diagram export improves", "dagre-export",
                         "The update fixes the PDF export view in DiagramLab."),
                    ]
            elif args.discovery_value and os.environ.get("YUNYI_DISCOVERY_FIXTURE") in {"fresh", "upgrade"}:
                articles = [
                    ("CSS scrolling fix lands", "css-scroll", "The patch fixes repeated jumps in embedded WebView content."),
                    ("CSS compatibility release", "css", "Routine CSS property release notes for Chromium."),
                    ("A supermarket opening report", "supermarket", "The public supermarket now extends its opening hours."),
                ]
                if (data / "new-public-candidate").exists():
                    articles.insert(0, ("CSS focus restoration update", "css-focus",
                                        "The patch prevents focus loss in narrow embedded WebView layouts."))
            elif args.discovery_value:
                articles = [
                    ("Chromium CSS compatibility release", "css", "Routine CSS property release notes for Chromium."),
                    ("Keeping state after the inspector closes", "state", "An included regression test reopens the inspector and restores its selected state."),
                    ("A supermarket opening report", "supermarket", "The public supermarket now extends its opening hours."),
                ]
            if args.global_surface:
                # 两份独立报道使用不同标题和地址。同版本的重启回放改用一个未见过的标题。
                replay = (data / "feed-replay").exists()
                articles = [
                    (
                        ("LumenMesh v3.1.0 released with CSS compatibility" if replay else
                         "LumenMesh 3.1.0 is now available for CSS builds") if feed_index == 0 else
                        "LumenMesh v3.1.0 ships responsive CSS for desktop WebView",
                        "lumenmesh-replay" if replay else "release-notes",
                        "Official release notes describe CSS and WebView compatibility.",
                    ),
                    ("Battery recall bulletin", "battery", "A battery recall was announced."),
                ]
                if replay:
                    articles.extend([
                        ("LumenMesh 3.2.0 ships new CSS packaging", "release-notes",
                         "Version 3.2.0 includes separate changes for CSS bundling."),
                        ("LumenMesh v3.1.0 released with previous CSS patches", "release-notes",
                         "An older archive item also links to the same release notes."),
                    ])
            if args.ceo_review:
                articles = [("NOVAFLEET 交付异常：北区 A 批次暂缓", "dispatch-delay",
                             "供货测试材料：北区批次暂缓，需核对交付。")]
                if (data / "ceo-feed-next").is_file():
                    articles.append(("NOVAFLEET 复核组发布手续更新", "dispatch-review",
                                     "已发布一条需核对的新批次手续。"))
                (data / f"ceo-feed-{feed_index + 1}-read").touch()
            batch_fields = {}
            if args.ceo_review and (data / "ceo-batch-feed").is_file():
                if feed_index == 0:
                    batch_fields = {
                        "north-a": ("NOVAFLEET", "A-960"),
                        "other-project": ("NOVAFLEET-OTHER", "A-960"),
                        "other-batch": ("NOVAFLEET", "A-960-2"),
                        "wrong-case": ("novafleet", "A-960"),
                    }
                    same_title = "NOVAFLEET 交付异常：北区 A 批次待核对"
                    articles.extend((same_title, slug, "同名未核实提醒：声称暂缓 40 单。") for slug in
                                    (*batch_fields, "text-only"))
                    articles.append(("NOVAFLEET 交付异常：南区 B 批次复核", "ambiguous", "供货记录。"))
                else:
                    articles.append(("NOVAFLEET 交付异常：北区 A 批次待核对", "north-a-repost", "同批转载。"))
                    batch_fields["north-a-repost"] = ("NOVAFLEET", "A-960")
            for title, slug, evidence in articles:
                item = SubElement(channel, "item")
                SubElement(item, "title").text = title
                SubElement(item, "link").text = f"https://{host}/{slug}"
                SubElement(item, "description").text = evidence
                if slug in batch_fields:
                    project, batch = batch_fields[slug]
                    SubElement(item, TAG, {"project_id": project, "batch_id": batch})
                if slug == "ambiguous":
                    SubElement(item, TAG, {"project_id": "NOVAFLEET", "batch_id": "A-960"})
                    SubElement(item, TAG, {"project_id": "NOVAFLEET", "batch_id": "B-480"})
                now = datetime.now(timezone.utc)
                if slug == "north-a-repost":
                    now -= timedelta(minutes=1)
                if args.global_surface and "3.1.0" in title:
                    now -= timedelta(days=1)
                SubElement(item, "pubDate").text = format_datetime(now)
            return tostring(root, encoding="utf-8")

        if args.global_surface:
            from yunyi_core.surfaces import Surfaces

            def trust_clock():
                marker = data / "trust-clock"
                if marker.exists():
                    return datetime.fromisoformat(marker.read_text(encoding="utf-8"))
                return datetime.now(timezone.utc)

            Surfaces.trust_now = staticmethod(trust_clock)

        real_service = service.Service

        class DiscoveryFixtureService(real_service):
            def _cognition_pass(self):
                if not (args.global_surface or args.discovery_value):
                    return super()._cognition_pass()
                # 这组场景不测试记忆提炼，隔离模型响应序列。
                return None

            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs, discovery_feeds=feeds, discovery_fetch=feed_fixture,
                                 discovery_explore=False)

        service.Service = DiscoveryFixtureService
        # __main__ 持有已导入的服务类，替换测试入口，不改变生产网络边界。
        from importlib import import_module
        import_module("yunyi_core.__main__").Service = DiscoveryFixtureService
    if args.workbench or args.parallel_chat or args.ceo_review:
        from importlib import import_module
        from runpy import run_path
        from yunyi_core import data_workbench

        if args.workbench:
            data_workbench.urlopen = run_path(str(Path(__file__).with_name("workbench-source.py")))["build"](data)

        args_ceo = args.ceo_review

        class ExperimentService(service.Service):
            def __init__(self, *args, **kwargs):
                if args_ceo:
                    def simulated_send(_payload, operation):
                        (data / "unexpected-mail-send").write_text(operation, encoding="utf-8")
                        return {"delivered": True}

                    kwargs["high_impact_handlers"] = {"mail.send": simulated_send}
                super().__init__(*args, **kwargs)
                if args_ceo and (pending := data / "ceo-pending-mail").is_file():
                    question = int(pending.read_text(encoding="utf-8"))
                    pending.unlink()
                    self.prepare_high_impact(question, "ceo-mail", "mail.send", {
                        "account": "fixture",
                        "to": ["procurement@example.test"],
                        "cc": [], "bcc": [], "attachments": [],
                        "subject": "交接草稿：需复核采购范围",
                        "body": "请复核两家报价的验收与配送范围。",
                    })

            def _cognition_pass(self):
                # 仅关闭这条夹具不测的后台模型压缩，保留真实回答、SQLite 和调度。
                return None

        service.Service = ExperimentService
        import_module("yunyi_core.__main__").Service = ExperimentService
    if args.ceo_review:
        # Hold only the correction's CSV projection. Upload, hashing, versioning and computation remain production code.
        from time import monotonic, sleep
        from yunyi_core import csv_workspace
        csv_project = csv_workspace.project

        def project_csv_with_source_latency(sources, selection, read):
            if (data / "ceo-hold-csv").is_file() and sources[-1]["resource"]["name"] == "今日交付.csv":
                (data / "ceo-csv-started").touch()
                deadline = monotonic() + 20
                while (data / "ceo-hold-csv").is_file() and monotonic() < deadline:
                    sleep(.02)
            if ((data / "ceo-hold-old-csv").is_file()
                    and sources[-1]["resource"]["name"] == "旧版重算.csv"):
                (data / "ceo-old-csv-started").touch()
                deadline = monotonic() + 20
                while (data / "ceo-hold-old-csv").is_file() and monotonic() < deadline:
                    sleep(.02)
                result = csv_project(sources, selection, read)
                (data / "ceo-old-csv-finished").touch()
                return result
            return csv_project(sources, selection, read)

        csv_workspace.project = project_csv_with_source_latency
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
import sys, json
expected = {script!r}
def supported(code):
    return code == expected or "Win32_OperatingSystem" in code and "$threshold = 80.0" in code
if "-Command" in sys.argv:
    assert supported(sys.stdin.buffer.read().decode("utf-8"))
elif "-File" in sys.argv:
    script = Path(sys.argv[-1])
    code = script.read_text(encoding="utf-8-sig")
    assert supported(code)
    if code == expected:
        sys.stdout.buffer.write(script.with_name("sample.json").read_bytes())
    else:
        print(json.dumps(dict(kind="event",version=1,id="first",source="local-device",subject="physical-memory",
            type="recovered",time="2026-12-07T00:00:01Z",facts=dict(usage_percent=80,threshold_percent=80))))
else:
    raise SystemExit(1)
""".format(script=fixture["watch_script"]), encoding="utf-8")
            shell.chmod(0o700)
            os.environ["PATH"] = str(fixture_bin) + os.pathsep + os.environ["PATH"]
    sys.argv = [sys.argv[0], "--data-dir", str(data)]
    main()
