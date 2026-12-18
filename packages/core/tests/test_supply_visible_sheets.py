from base64 import b64encode
from hashlib import sha256
from io import BytesIO
from time import monotonic, sleep

import pytest
from openpyxl import Workbook

from yunyi_core.service import Service


def submit_workbook(tmp_path, vault, workbook):
    out = BytesIO()
    workbook.save(out)
    raw = out.getvalue()
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        workspace = app.handlers["chat.send"](text="分析缺料，截止 2026-12-12", structured_files=[
            {"name": "缺料来源.xlsx", "content_base64": b64encode(raw).decode()},
        ])["structured"]
        until = monotonic() + 5
        while True:
            saved = app.handlers["structured.get"](id=workspace)["structuredAnalyses"][0]
            if saved["status"] != "loading" or monotonic() >= until:
                break
            sleep(0.01)
        origin = saved["evidence"][0]
        assert origin["sha256"] == sha256(raw).hexdigest()
        ref = origin["resource"]
        assert raw == app.resources.read(ref["id"], ref["version"])
        return saved
    finally:
        app.close()


@pytest.mark.parametrize(("archive_state", "allocated"), [("hidden", 1), ("veryHidden", 1), ("visible", 5)])
def test_shortage_analysis_uses_inventory_from_visible_sheets_only(tmp_path, vault, archive_state, allocated):
    workbook = Workbook()
    order = workbook.active
    order.title = "订单"
    order.append(("order_id", "product", "quantity", "priority"))
    order.append(("O1", "P1", 5, 1))
    bom = workbook.create_sheet("有效 BOM")
    bom.append(("product", "sku", "quantity_per"))
    bom.append(("P1", "A", 1))
    stock = workbook.create_sheet("本期库存")
    archive = workbook.create_sheet("历史库存")
    for sheet, lot, amount in [(stock, "CURRENT", 1), (archive, "ARCHIVE", 99)]:
        sheet.append(("lot_id", "sku", "on_hand", "locked"))
        sheet.append((lot, "A", amount, 0))
    archive.sheet_state = archive_state
    workbook.create_sheet("在途").append(("purchase_id", "sku", "quantity", "eta", "status"))

    saved = submit_workbook(tmp_path, vault, workbook)
    assert saved["status"] == "complete", saved["summary"]
    row, = saved["rows"]
    assert row["values"] == {"orderId": "O1", "sku": "A", "required": 5,
                             "allocated": allocated, "shortage": 5 - allocated}
    locators = [source["locator"] for source in row["evidence"]]
    assert ("历史库存 · 第 2 行" in locators) == (archive_state == "visible")


def test_shortage_analysis_explains_workbook_with_no_visible_business_sheet(tmp_path, vault):
    workbook = Workbook()
    workbook.active.title = "说明"
    workbook.active.append(("说明",))
    order = workbook.create_sheet("订单")
    order.append(("order_id", "product", "quantity", "priority"))
    order.append(("O1", "P1", 5, 1))
    order.sheet_state = "hidden"
    saved = submit_workbook(tmp_path, vault, workbook)
    assert saved["status"] == "failed"
    assert "没有可用的可见业务工作表" in saved["summary"]
    assert not saved["rows"] and not saved.get("export")
