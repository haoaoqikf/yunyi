from itertools import repeat
from pathlib import Path

import pytest

from yunyi_core import file_delivery
from yunyi_core.errors import UserError

PDF = b"%PDF-1.7\nfixture"


class Response:
    def __init__(self, status=200, headers=None, pieces=(PDF,)):
        self.status = status
        self.headers = headers or {}
        self.pieces = iter(pieces)

    def getheader(self, key):
        return self.headers.get(key)

    def read1(self, limit):
        return next(self.pieces, b"")[:limit]


def fake_network(monkeypatch, responses, *, addresses=None):
    calls = []
    closed = []
    responses = iter(responses)
    monkeypatch.setattr(file_delivery.socket, "getaddrinfo", lambda host, *a, **kw: [
        (2, 1, 6, "", (ip, 0))
        for ip in (addresses or {}).get(host, ("93.184.216.34",))
    ])

    def connect(scheme, host, port, address, timeout):
        class Connection:
            def request(self, operation, target, headers):
                calls.append((scheme, address, operation, target, headers))

            def getresponse(self):
                return next(responses)

            def close(self):
                closed.append(host)

        return Connection()

    monkeypatch.setattr(file_delivery, "_connection", connect)
    return calls, closed


def test_download_and_export_without_project_directory(tmp_path, monkeypatch):
    target = tmp_path / "Downloads" / "云仪"
    monkeypatch.setattr(file_delivery, "default_download_directory", lambda: target)
    calls, closed = fake_network(monkeypatch, [Response(headers={
        "Content-Type": "application/pdf; charset=utf-8",
        "Content-Disposition": "attachment; filename*=UTF-8''%E7%A0%94%E7%A9%B6.pdf",
        "Content-Length": str(len(PDF)),
    })])
    result = file_delivery.fetch_download("https://public.example/download?id=123")
    first = file_delivery.export_file(result.data, result.name)
    first.write_bytes(b"existing file")
    second = file_delivery.export_file(result.data, result.name)
    assert result.media_type == "application/pdf"
    assert first == target / "研究.pdf"
    assert first.read_bytes() == b"existing file"
    assert second == target / "研究 (1).pdf"
    assert second.read_bytes() == PDF
    assert set(target.iterdir()) == {first, second}
    assert calls[0][:4] == ("https", "93.184.216.34", "GET", "/download?id=123")
    assert closed == ["public.example"]


def test_relative_redirect_revalidates_and_preserves_public_peer(monkeypatch):
    calls, closed = fake_network(monkeypatch, [
        Response(302, {"Location": "/target.pdf"}),
        Response(headers={"Content-Type": "application/pdf"}),
    ])
    assert file_delivery.fetch_download("https://public.example/source").name == "target.pdf"
    assert [call[3] for call in calls] == ["/source", "/target.pdf"]
    assert closed == ["public.example", "public.example"]


def test_public_download_rejects_nonpublic_redirect_before_connect(monkeypatch):
    calls, _ = fake_network(monkeypatch,
        [Response(302, {"Location": "https://internal.example/report.pdf"})],
        addresses={"internal.example": ("192.168.4.10",)})
    with pytest.raises(UserError, match="公网"):
        file_delivery.fetch_download("https://public.example/source")
    assert len(calls) == 1


@pytest.mark.parametrize("url", ["ftp://public.example/report.pdf", "https://user:secret@public.example",
                                 "https://public.example:8080/report.pdf", "https://local.example"])
def test_does_not_connect_to_ineligible_urls(monkeypatch, url):
    calls, _ = fake_network(monkeypatch, [], addresses={"local.example": ("127.0.0.1",)})
    with pytest.raises(UserError, match="公网"):
        file_delivery.fetch_download(url)
    assert calls == []


@pytest.mark.parametrize("response", [
    Response(headers={"Content-Length": "999"}),
    Response(pieces=repeat(b"xxxxxxxxxx", 3)),
])
def test_download_bound_applied_to_metadata_and_actual_stream(monkeypatch, response):
    monkeypatch.setattr(file_delivery, "MAX_DOWNLOAD_BYTES", 20)
    _, closed = fake_network(monkeypatch, [response])
    with pytest.raises(UserError, match="上限"):
        file_delivery.fetch_download("https://public.example/report.pdf")
    assert closed == ["public.example"]


@pytest.mark.parametrize("name", ["CON.txt", "LPT¹.doc", "../elsewhere.pdf", r"folder\sample.pdf",
                                  "demo.pdf:stream", "demo.pdf."])
def test_export_rejects_nonportable_filenames_without_creating_output(tmp_path, name):
    with pytest.raises(UserError, match="文件名"):
        file_delivery.export_file(PDF, name, directory=tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_export_reports_unavailable_explicit_directory(tmp_path):
    with pytest.raises(UserError, match="仍保存在云仪"):
        file_delivery.export_file(PDF, "report.pdf", directory=tmp_path / "missing")
    assert list(tmp_path.iterdir()) == []


def test_https_downgrade_is_not_followed(monkeypatch):
    calls, _ = fake_network(monkeypatch, [
        Response(302, {"Location": "http://public.example/report.pdf"}),
    ])
    with pytest.raises(UserError, match="降级"):
        file_delivery.fetch_download("https://public.example/source")
    assert len(calls) == 1
