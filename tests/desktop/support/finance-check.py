"""Business E2E: real files, core command boundary, versions, and a late worker."""
import base64
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
from threading import Event

support = Path(__file__).parent
common = runpy.run_path(str(support / "supply-check.py"))
fixture = runpy.run_path(str(support / "finance-fixture.py"))
Core, current, settled, complete = (common[k] for k in ("Core", "current", "settled", "complete"))

import finance_review
from yunyi_core.service import Service

QUESTION = "财务对账，核对 2026-11 的发票与流水"
CHANGE = "退款按实际到账月份重算，手续费单独列出来"


class FinanceCore(Core):
    def __init__(self, path):
        self.proc = subprocess.Popen(
            [sys.executable, str(support / "roles-core.py"), "--data-dir", str(path)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8",
        )
        self.seq = 0
        assert self.rpc("status") == {"ready": True}


def uploads(files):
    return [{"name": Path(f).name, "content_base64": base64.b64encode(Path(f).read_bytes()).decode()} for f in files]


def by_reference(snapshot):
    return {row["values"]["reference"]: row for row in snapshot["rows"]}


def check_cases(tmp):
    files = fixture["make"](tmp / "files")
    data = uploads(files)
    core = FinanceCore(tmp / "app")
    try:
        first = core.rpc("chat.send", text=QUESTION, structured_files=data)
        id = first["structured"]
        v1 = complete(core.rpc, id)
        rows = by_reference(v1)
        assert v1["domain"] == "finance" and v1["version"] == 1, v1
        assert rows["SUP-A / INV-A1"]["values"]["settled"] == "¥6,000.00"
        assert rows["SUP-A / INV-A2"]["values"]["settled"] == "¥3,000.00"
        assert rows["SUP-A / INV-A2"]["values"]["difference"] == "¥1,000.00"
        assert rows["SUP-B / INV-A1"]["values"]["difference"] == "¥200.00"
        assert "缺少有效发票匹配" in rows["BANK-A / UNKNOWN-1 · 待核对"]["values"]["status"]
        assert len(v1["audit"]) == 1 and "重复记录" in v1["audit"][0]["excerpt"]
        assert all(item["label"] != "ledger-b.csv" for item in rows["SUP-A / INV-A1"]["evidence"])
        refund = next(e for e in rows["BANK-B / REF-1"]["evidence"] if e["label"] == "refund.pdf")
        assert refund["page"] == 1
        ref = refund["resource"]
        raw = core.rpc("resource.get", id=ref["id"], version=ref["version"])
        assert hashlib.sha256(base64.b64decode(raw["content_base64"])).hexdigest() == refund["sha256"]
        assert uploads(files) == data, "the source files are read-only"

        # A later external file edit can't change the frozen account snapshot.
        Path(files[1]).write_text("changed by fixture, not by application", encoding="utf-8")
        after_edit = uploads(files)
        core.rpc("chat.send", text=CHANGE, structured_id=id)
        v2 = complete(core.rpc, id)
        rows = by_reference(v2)
        assert v2["version"] == 2 and current(core.rpc, id, 1) == v1
        assert rows["SUP-B / INV-A1"]["values"]["difference"] == "¥0.00"
        assert rows["BANK-A / FEE-1"]["values"]["amount"] == "¥12.30"
        assert "未付 ¥1,000.00" in v2["summary"] and "净支付 ¥11,000.00" in v2["summary"]
        assert v1["selection"]["refundBasis"] == "booked" and v2["selection"]["refundBasis"] == "received"
        assert "本期不计入" in rows["BANK-B / REF-1"]["values"]["status"]
        ref = v2["export"]
        downloaded = core.rpc("resource.get", id=ref["id"], version=ref["version"])
        assert json.loads(base64.b64decode(downloaded["content_base64"])) == {k: v for k, v in v2.items() if k != "export"}
        assert uploads(files) == after_edit

        # Conflicting duplicates are not silently resolved by input order.
        bad = list(data)
        csv_text = base64.b64decode(bad[1]["content_base64"]).decode("utf-8")
        first_entry = csv_text.splitlines()[1]
        conflicting = first_entry.replace(",9000,INV-A1=6000|INV-A2=3000", ",9001,INV-A1=6000|INV-A2=3001")
        bad[1] = {**bad[1], "content_base64": base64.b64encode((csv_text + conflicting + "\n").encode()).decode()}
        rejected = settled(core.rpc, core.rpc("chat.send", text=QUESTION, structured_files=bad)["structured"])
        assert rejected["status"] == "failed" and "冲突" in rejected["summary"] and "export" not in rejected

        # No approval fixture: report is partial and does not claim a final balance.
        missing = settled(core.rpc, core.rpc("chat.send", text=QUESTION + "，退款按实际到账月份", structured_files=data[:-1])["structured"])
        assert missing["status"] == "partial" and "以上金额为暂算" in missing["summary"]
        assert "缺少签批到账日期" in by_reference(missing)["BANK-B / REF-1"]["values"]["status"]
    finally:
        core.close()

    core = FinanceCore(tmp / "app")
    try:
        assert current(core.rpc, id) == v2 and current(core.rpc, id, 1) == v1
    finally:
        core.close()


def check_late(tmp):
    files = fixture["make"](tmp / "late-files")
    service = Service(tmp / "late-app", lambda *args: None, defer_polling=True, discovery_feeds=(),
                      structured_domains={"finance": finance_review})
    ready, release = Event(), Event()
    calculate = finance_review.project

    def delayed(sources, chosen, read):
        output = calculate(sources, chosen, read)
        if chosen["refundBasis"] == "booked":
            ready.set()
            assert release.wait(15)
        return output

    def rpc(name, **params):
        return service.handlers[name](**params)

    finance_review.project = delayed
    try:
        id = rpc("chat.send", text=QUESTION, structured_files=uploads(files))["structured"]
        assert ready.wait(10), "first provider calculation did not finish"
        rpc("chat.send", text=CHANGE, structured_id=id)
        v2 = complete(rpc, id)
        release.set()
        service.supply_analyses.pool.shutdown(wait=True)
        assert current(rpc, id) == v2 and v2["version"] == 2 and "未付 ¥1,000.00" in v2["summary"]
        assert current(rpc, id, 1)["status"] == "failed" and "export" not in current(rpc, id, 1)
        history = rpc("history.inspect", kind="structured", id=id)["historyDetail"]["items"]
        assert "未发布旧结果" in history[-1]["answer"], "Superseded run must not appear active in history"

    finally:
        finance_review.project = calculate
        release.set()
        service.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="yunyi-finance-") as tmp:
        check_cases(Path(tmp))
        check_late(Path(tmp))
    print("finance-review: 2 business E2E paths passed")
