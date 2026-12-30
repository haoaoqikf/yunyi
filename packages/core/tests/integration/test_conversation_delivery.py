import base64
import sys

import pytest
from pydantic_ai.capabilities import LocalWorkspace

from support import harness
from yunyi_core.agent import agent_factory, workspace_dispatch, tools
from yunyi_core.errors import UserError
from yunyi_core.execution_trust import CAPABILITIES
from yunyi_core.file_delivery import DownloadedFile
from yunyi_core.service import Service
from yunyi_core.storage import message


@pytest.fixture(autouse=True)
def posix_workspace_for_cloud_acceptance(monkeypatch):
    if sys.platform != "win32":
        monkeypatch.setattr(workspace_dispatch, "WindowsWorkspace", LocalWorkspace)
        monkeypatch.setattr(agent_factory, "WindowsWorkspace", LocalWorkspace)


def grant(app):
    app.trust.grant(0, {name: spec[0] for name, spec in CAPABILITIES.items()})


def ask(app, provider, text, tool, args):
    provider.steps.extend([
        {"kind": "tool", "name": tool, "args": args},
        {"kind": "text", "text": "请查看结果。"},
    ])
    sent = app.handlers["chat.send"](text=text)
    data = app.handlers["timeline"]()
    reply = next(item for item in data["messages"] if item["reply_to"] == sent["id"])
    surfaces = [item for item in data["surfaces"] if item["message"] == sent["id"]]
    assert not any(card["kind"] in {"config", "approval", "decision", "execution_trust"} for card in surfaces), surfaces
    return reply, surfaces


def test_generate_and_revise_web_without_a_directory(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        grant(app)
        original, _ = ask(app, provider, "做一个复利网页给我看", "create_web_artifact",
                          {"name": "复利", "html": "<h1>复利 v1</h1>"})
        source = original["resources"][0]
        edited, _ = ask(app, provider, "把刚才的网页改成新版", "create_web_artifact",
                       {"name": source["name"], "html": '<h1>复利 v2</h1><script src="demo.js"></script>',
                        "assets": {"demo.js": "document.body.dataset.loaded = 'yes';"},
                        "previous_id": source["id"], "previous_version": source["version"]})
        target = edited["resources"][0]
        assert target == {**source, "version": 2}
        assert not app.config.get("local_workspace")["configured"]
        for ref, text in ((source, "复利 v1"), (target, "复利 v2")):
            res = app.handlers["resource.get"](id=ref["id"], version=ref["version"])
            decoded = base64.b64decode(res["content_base64"]).decode()
            assert text in decoded
            assert ("document.body.dataset.loaded" in decoded) == (ref["version"] == 2)


def test_text_and_export_need_no_workspace(tmp_path, vault, monkeypatch):
    root = tmp_path / "Downloads" / "云仪"
    monkeypatch.setattr("yunyi_core.file_delivery.default_download_directory", lambda: root)
    with harness(tmp_path, vault) as (app, provider):
        grant(app)
        reply, _ = ask(app, provider, "给我生成一个 CSV 文件", "create_text_artifact",
                       {"name": "结果.csv", "content": "id,value\n1,100\n"})
        ref = reply["resources"][0]
        _, surfaces = ask(app, provider, "导出刚才的 CSV", "export_resource",
                          {"resource_id": ref["id"], "version": ref["version"]})
        assert (root / "结果.csv").read_text() == "id,value\n1,100\n"
        assert next(card for card in surfaces if card["kind"] == "file")["payload"]["path"] == str(root / "结果.csv")
        assert not app.config.get("local_workspace")["configured"]


def test_download_location_collision_and_reveal(tmp_path, vault, monkeypatch):
    data = b"%PDF-1.4 fixture"
    monkeypatch.setattr(tools, "fetch_download", lambda url, name: DownloadedFile(name or "book.pdf", data, "application/pdf"))
    root = tmp_path / "Downloads" / "云仪"
    monkeypatch.setattr("yunyi_core.file_delivery.default_download_directory", lambda: root)
    revealed = []
    with harness(tmp_path, vault) as (app, provider):
        grant(app)
        monkeypatch.setattr(app, "_reveal_delivery", revealed.append)
        for expected in ("book.pdf", "book (1).pdf"):
            reply, surfaces = ask(app, provider, "下载这份 PDF", "download_file",
                                  {"url": "https://example.org/book.pdf"})
            assert reply["resources"][0]["kind"] == "pdf"
            file = next(card for card in surfaces if card["kind"] == "file")
            assert file["payload"]["path"] == str(root / expected)
            assert file["state"] == "已完成" and file["phase"] == "settled"
            assert file["actions"] == [{"id": "reveal", "style": "primary"}]
            assert (root / expected).read_bytes() == data
            assert app.handlers["surface.act"](id=file["id"], action="reveal", revision=file["revision"])["applied"]
            assert revealed[-1] == str(root / expected)
        assert not app.config.get("local_workspace")["configured"]


def test_saved_destination_does_not_change_workspace_and_failed_export_retains_resource(tmp_path, vault, monkeypatch):
    data = b"%PDF-1.4 fixture"
    monkeypatch.setattr(tools, "fetch_download", lambda url, name: DownloadedFile("book.pdf", data, "application/pdf"))
    saved = tmp_path / "personal"
    saved.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        grant(app)
        app.config.set("download_directory", str(saved))
        _, surfaces = ask(app, provider, "下载到我的默认目录", "download_file", {"url":"https://example.org/book.pdf"})
        assert (saved / "book.pdf").read_bytes() == data
        assert any(card["kind"] == "file" for card in surfaces)
        def fail(*args, **kwargs):
            raise UserError("导出目录不可写")
        monkeypatch.setattr(tools, "export_file", fail)
        reply, surfaces = ask(app, provider, "再下载一份", "download_file", {"url":"https://example.org/book.pdf"})
        assert not any(card["kind"] == "file" for card in surfaces)
        ref = reply["resources"][0]
        result = app.handlers["resource.get"](id=ref["id"], version=ref["version"])
        assert base64.b64decode(result["content_base64"]) == data
        assert not app.config.get("local_workspace")["configured"]


def test_existing_project_write_reuses_global_grant(tmp_path, vault):
    root = tmp_path / "project"
    root.mkdir()
    target = root / "page.txt"
    target.write_text("old")
    with harness(tmp_path, vault) as (app, provider):
        app.config.set("local_workspace", str(root))
        grant(app)
        ask(app, provider, "修改项目中的 page.txt", "write_file", {"path": "page.txt", "content": "new"})
        assert target.read_text() == "new"


def test_revoked_download_cannot_fetch_and_shows_one_global_card(tmp_path, vault, monkeypatch):
    monkeypatch.setattr(tools, "fetch_download", lambda *args, **kwargs: pytest.fail("撤权后不应开始下载"))
    with harness(tmp_path, vault) as (app, provider):
        grant(app)
        app.trust.revoke(1)
        provider.steps.append({"kind": "tool", "name": "download_file",
                               "args": {"url": "https://example.org/book.pdf"}})
        app.handlers["chat.send"](text="下载这份 PDF")
        cards = [card for card in app.timeline()["surfaces"] if card["kind"] in
                 {"execution_trust", "config", "approval", "decision"}]
        assert [card["kind"] for card in cards] == ["execution_trust"]


def test_high_impact_cards_submit_exact_payload_once_or_never(tmp_path, vault):
    sent, charges = [], []
    service = Service(tmp_path, lambda *_: None, vault, defer_polling=True,
                      high_impact_handlers={
                          "mail.send": lambda args, key: sent.append((args, key)),
                          "payment.submit": lambda args, key: charges.append((args, key)),
                      })
    try:
        grant(service)
        with service.store.connect() as db:
            question = message(db, "用户", "用测试服务准备一封邮件和一笔支付")
        mail = {"account": "mock", "to": ["a@example.test"], "cc": [], "bcc": [],
                "subject": "确认内容", "body": "正文", "attachments": []}
        service.prepare_high_impact(question, "mail", "mail.send", mail)
        card = next(s for s in service.timeline()["surfaces"] if s["origin"] == "high-impact")
        assert card["payload"]["preview"] == "正文" and not sent
        assert len([s for s in service.timeline()["surfaces"] if s["origin"] == "high-impact"]) == 1
        mail["to"] = ["b@example.test"]
        service.prepare_high_impact(question, "mail", "mail.send", mail)
        assert not service.act(card["id"], "choose_0", card["revision"])["applied"]
        fresh = next(s for s in service.timeline()["surfaces"] if s["id"] == card["id"])
        assert service.act(fresh["id"], "choose_0", fresh["revision"])["applied"]
        assert not service.act(fresh["id"], "choose_0", fresh["revision"])["applied"]
        assert sent == [(mail, "mail")]

        payment = {"merchant": "假商家", "payment_method": "mock", "order": "1",
                   "amount_minor": 1234, "currency": "CNY"}
        service.prepare_high_impact(question, "payment", "payment.submit", payment)
        pay = next(s for s in service.timeline()["surfaces"] if s["id"] == "high-impact:payment")
        assert "金额：12.34 CNY" in pay["payload"]["target"] and not charges
        assert service.act(pay["id"], "choose_1", pay["revision"])["applied"]
        assert not service.act(pay["id"], "choose_0", pay["revision"])["applied"]
        assert not charges
    finally:
        service.close()


@pytest.mark.parametrize(("disposition", "explicit_name", "expected"), [
    ("attachment; filename=report.csv; filename*=UTF-8''%E7%BB%8F%E8%90%A5%E6%8A%A5%E8%A1%A8.csv",
     None, "经营报表.csv"),
    ("attachment; filename*=UTF-8''%E7%BB%8F%E8%90%A5%E6%8A%A5%E8%A1%A8.csv; filename=report.csv",
     None, "经营报表.csv"),
    ("attachment; filename=report.csv; filename*=UTF-8''%FF.csv", None, "report.csv"),
    ("attachment; filename=report.csv; filename*=UTF-8''%E7%BB%8F%E8%90%A5%E6%8A%A5%E8%A1%A8.csv",
     "指定名称.csv", "指定名称.csv"),
])
def test_download_delivery_preserves_server_unicode_filename(tmp_path, vault, monkeypatch,
                                                            disposition, explicit_name, expected):
    import http.client
    import socket
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from pathlib import Path
    from threading import Thread
    from types import SimpleNamespace

    from yunyi_core import file_delivery

    data = "月份,营收\n2022-12,42\n".encode()

    class LocalDocument(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=UTF-8")
            self.send_header("Content-Disposition", disposition)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    # Model and document bytes are served on loopback. The synthetic public
    # DNS entry never dials outside the test server, and global socket guards stay on.
    url = "https://public.example/fallback.csv"
    with ThreadingHTTPServer(("127.0.0.1", 0), LocalDocument) as server:
        thread = Thread(target=lambda: server.serve_forever(poll_interval=.05), daemon=True)
        thread.start()
        monkeypatch.setattr(file_delivery, "socket", SimpleNamespace(
            SOCK_STREAM=socket.SOCK_STREAM,
            getaddrinfo=lambda *_a, **_kw: [(2, 1, 6, "", ("93.184.216.34", 0))],
        ))
        monkeypatch.setattr(file_delivery, "_connection", lambda *args: http.client.HTTPConnection(
            *server.server_address, timeout=3,
        ))
        monkeypatch.setattr(Service, "start_polling", lambda _: None)
        root = tmp_path / "Downloads" / "云仪"
        monkeypatch.setattr(file_delivery, "default_download_directory", lambda: root)
        try:
            with harness(tmp_path, vault) as (app, provider):
                app.discovery.changed = lambda: None
                grant(app)
                args = {"url": url}
                if explicit_name:
                    args["name"] = explicit_name
                for index in (0, 1):
                    reply, surfaces = ask(app, provider, "下载这份经营报表 CSV", "download_file", args)
                    resource, = reply["resources"]
                    assert resource["name"] == expected
                    saved = next(card for card in surfaces if card["kind"] == "file")["payload"]
                    expected_path = root / (f"{Path(expected).stem} (1).csv" if index else expected)
                    assert saved["path"] == str(expected_path)
                    assert expected_path.read_bytes() == data
                    assert app.resources.read(resource["id"], resource["version"]) == data
                assert sorted(entry.name for entry in root.iterdir()) == sorted([
                    expected, f"{Path(expected).stem} (1).csv",
                ])
        finally:
            server.shutdown()
            thread.join(timeout=3)
