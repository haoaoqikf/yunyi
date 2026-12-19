from base64 import b64encode
from hashlib import sha256
from io import BytesIO
from time import monotonic, sleep

from openpyxl import Workbook

from yunyi_core.service import Service


def test_shortage_analysis_evidence_links_to_physical_csv_record_start(tmp_path, vault):
    orders = ('order_id,product,quantity,priority,memo\r\n'
              'O1,P1,2,1,"中文备注第一行\r\n备注第二行"\r\n'
              'O2,P2,5,1,正常\r\n').encode()
    book = Workbook()
    sheet = book.active
    sheet.title = "BOM 来源"
    sheet.append(("product", "sku", "quantity_per"))
    sheet.append(("P1", "A", 1))
    sheet.append(("P2", "B", 1))
    buffer = BytesIO()
    book.save(buffer)
    files = [
        ("订单原表.csv", orders), ("BOM 原表.xlsx", buffer.getvalue()),
        ("库存.csv", b"lot_id,sku,on_hand,locked\nL1,A,1,0\nL2,B,3,0\n"),
        ("在途.csv", b"purchase_id,sku,quantity,eta,status\n"),
    ]
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        workspace = app.handlers["chat.send"](text="分析缺料，截止 2026-12-12", structured_files=[
            {"name": name, "content_base64": b64encode(raw).decode()} for name, raw in files
        ])["structured"]
        deadline = monotonic() + 5
        while True:
            snapshot = app.handlers["structured.get"](id=workspace)["structuredAnalyses"][0]
            if snapshot["status"] != "loading" or monotonic() >= deadline:
                break
            sleep(0.01)
        assert snapshot["status"] == "complete", snapshot["summary"]
        rows = snapshot["rows"]
        assert [(r["values"]["orderId"], r["values"]["shortage"]) for r in rows] == [("O1", 1), ("O2", 2)]
        order_evidence = [next(e for e in row["evidence"] if e["label"] == "订单原表.csv") for row in rows]
        assert [item["locator"] for item in order_evidence] == ["第 2 行", "第 4 行"]
        assert all(e["sha256"] == sha256(orders).hexdigest() for e in order_evidence)
        bom_evidence = [next(e for e in row["evidence"] if e["label"] == "BOM 原表.xlsx") for row in rows]
        assert [item["locator"] for item in bom_evidence] == ["BOM 来源 · 第 2 行", "BOM 来源 · 第 3 行"]
        ref = order_evidence[1]["resource"]
        assert app.resources.read(ref["id"], ref["version"]) == orders
    finally:
        app.close()
