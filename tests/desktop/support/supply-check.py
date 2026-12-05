"""Service-level business checks through the desktop's JSON-lines core API."""
import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from threading import Event
from time import monotonic, sleep


spec = importlib.util.spec_from_file_location("supply_core", Path(__file__).with_name("supply-core.py"))
core_entry = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core_entry)

from yunyi_core import supply_analysis
from yunyi_core.service import Service
from yunyi_core.protocol import validator

spec = importlib.util.spec_from_file_location("supply_fixture", Path(__file__).with_name("supply-fixture.py"))
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)
EDIT = "不使用已批准替代，把在途 PO-17 推迟到 2026-12-20"


def prompt(files):
    return "分析缺料，截止 2026-12-12。分析来源：" + "、".join(f'"{file}"' for file in files)


def result(snapshot):
    return [(row["values"]["orderId"], row["values"]["shortage"]) for row in snapshot["rows"]]


def current(rpc, id, version=None):
    params = {"id": id}
    if version is not None:
        params["version"] = version
    return rpc("structured.get", **params)["structuredAnalyses"][0]


def settled(rpc, id):
    end = monotonic() + 15
    while monotonic() < end:
        item = current(rpc, id)
        if item["status"] != "loading":
            return item
        sleep(.025)
    raise AssertionError("worker did not finish")


def complete(rpc, id):
    item = settled(rpc, id)
    assert item["status"] == "complete", item
    return item


class Core:
    def __init__(self, path):
        self.proc = subprocess.Popen([sys.executable, str(Path(__file__).with_name("supply-core.py")), "--data-dir", str(path)],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     text=True, encoding="utf-8")
        self.seq = 0
        assert self.rpc("status") == {"ready": True}

    def rpc(self, method, *, expected_error=None, **params):
        self.seq += 1
        id = f"supply-{self.seq}"
        self.proc.stdin.write(json.dumps({"version": 1, "kind": "request", "id": id,
                                         "method": method, "params": params}) + "\n")
        self.proc.stdin.flush()
        for line in self.proc.stdout:
            msg = json.loads(line)
            if msg.get("id") == id:
                if expected_error:
                    assert expected_error in msg.get("error", ""), msg
                    return None
                assert "error" not in msg, msg.get("error")
                if method in ("timeline", "structured.get"):
                    assert validator.is_valid(msg), list(validator.iter_errors(msg))[:1]
                return msg["result"]
        raise AssertionError("core exited before responding")

    def close(self):
        self.proc.communicate(timeout=15)
        assert self.proc.returncode == 0


def grant(rpc):
    rpc("chat.send", text="开启全局执行授权")
    surface = next(x for x in rpc("timeline")["surfaces"] if x["kind"] == "execution_trust")
    assert rpc("surface.act", id=surface["id"], action="grant_all", revision=surface["revision"])["applied"]


def check_formats(tmp):
    files = fixture.make(tmp / "input")
    digests = {file: hashlib.sha256(Path(file).read_bytes()).digest() for file in files}
    core = Core(tmp / "app")
    try:
        core.rpc("chat.send", text=prompt(files), expected_error="全局执行授权")
        grant(core.rpc)
        start = core.rpc("chat.send", text=prompt(files))
        id = start["structured"]
        v1 = complete(core.rpc, id)
        assert v1["version"] == 1 and result(v1) == [("A", 50), ("B", 60)], v1
        audit = [x["excerpt"] for x in v1["audit"]]
        for value in ("锁定量 40", "重复记录", "PO-18", "PO-19", "M-DRAFT"):
            assert any(value in x for x in audit), audit
        same_name = [x for x in v1["evidence"] if x["label"] == "approval.pdf"]
        assert len(same_name) == 2 and len({x["sha256"] for x in same_name}) == 2
        used = [x for x in v1["rows"][0]["evidence"] if x.get("page") == 1]
        assert len(used) == 1 and "M-ALT" in used[0]["excerpt"]
        raw = core.rpc("resource.get", id=used[0]["resource"]["id"], version=used[0]["resource"]["version"])
        assert hashlib.sha256(base64.b64decode(raw["content_base64"])).hexdigest() == used[0]["sha256"]
        assert {file: hashlib.sha256(Path(file).read_bytes()).digest() for file in files} == digests
        # An externally edited input is not silently re-read by a selection update.
        Path(files[2]).write_text("changed by test fixture", encoding="utf-8")
        expected_files = {file: Path(file).read_bytes() for file in files}
        update = core.rpc("chat.send", text=EDIT, structured_id=id)
        assert update["structured"] == id
        v2 = complete(core.rpc, id)
        assert v2["version"] == 2 and result(v2) == [("A", 120), ("B", 60)], v2
        assert current(core.rpc, id, 1) == v1
        ref = v2["export"]
        exported = core.rpc("resource.get", id=ref["id"], version=ref["version"])
        assert json.loads(base64.b64decode(exported["content_base64"])) == {k: v for k, v in v2.items() if k != "export"}
        assert {file: Path(file).read_bytes() for file in files} == expected_files
        before = core.rpc("timeline", at=start["reply_id"])
        assert before["structuredAnalyses"][0] == v1
    finally:
        core.close()
    core = Core(tmp / "app")
    try:
        assert current(core.rpc, id) == v2
        assert current(core.rpc, id, 1) == v1
    finally:
        core.close()


def check_upload(tmp):
    files = fixture.make(tmp / "upload-input")
    structured_files = [{"name": Path(file).name, "content_base64": base64.b64encode(Path(file).read_bytes()).decode()}
                        for file in files]
    core = Core(tmp / "upload-app")
    try:
        text = "用这些文件分析缺料，截止2026年12月12日"
        invalid = [{"name": "../inventory.csv", "content_base64": "QQ=="}]
        core.rpc("chat.send", text=text, structured_files=invalid, expected_error="名称无效")
        call = core.rpc("chat.send", text=text, structured_files=structured_files)
        first = complete(core.rpc, call["structured"])
        assert result(first) == [("A", 50), ("B", 60)]
        # Truly conflicting duplicate business records fail closed instead of
        # counting either or selecting by input order.
        fields = "purchase_id,sku,quantity,eta,status\nPO-17,M-1,40,2026-12-11,confirmed\n"
        conflicts = structured_files.copy()
        conflicts[3] = {"name": "purchasing.csv", "content_base64": base64.b64encode(
            (fields + "PO-17,M-1,42,2026-12-11,confirmed\n").encode()).decode()}
        failed = core.rpc("chat.send", text=text, structured_files=conflicts)["structured"]
        error = settled(core.rpc, failed)
        assert error["status"] == "failed" and "冲突记录" in error["summary"] and "export" not in error
        assert current(core.rpc, call["structured"]) == first
    finally:
        core.close()


def check_late(tmp):
    # Hold v1 after running actual source parsing and allocation. v2 still
    # computes normally; the late callback then has to pass the production gate.
    files = fixture.make(tmp / "late-input")
    svc = Service(tmp / "late-app", lambda *args: None, defer_polling=True, discovery_feeds=())
    old_ready, release = Event(), Event()
    original = supply_analysis._calculate
    def reorder(*args):
        output = original(*args)
        if args[1]["includeSubstitutes"]:
            old_ready.set()
            assert release.wait(15)
        return output

    supply_analysis._calculate = reorder
    try:
        rpc = lambda name, **params: svc.handlers[name](**params)
        grant(rpc)
        id = rpc("chat.send", text=prompt(files))["structured"]
        assert old_ready.wait(10)
        rpc("chat.send", text=EDIT, structured_id=id)
        final = complete(rpc, id)
        assert result(final) == [("A", 120), ("B", 60)]
        release.set()
        svc.supply_analyses.pool.shutdown(wait=True)
        assert current(rpc, id) == final
        superseded = current(rpc, id, 1)
        assert superseded["status"] == "failed" and "替代" in superseded["summary"]
        assert "export" not in superseded and not superseded["rows"]
    finally:
        supply_analysis._calculate = original
        release.set()
        svc.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="yunyi-supply-") as path:
        check_formats(Path(path))
        check_late(Path(path))
        check_upload(Path(path))
    print("supply-analysis: 3 business E2E checks passed")
