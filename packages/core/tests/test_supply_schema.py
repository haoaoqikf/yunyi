from base64 import b64encode
from io import BytesIO
from time import monotonic, sleep

from openpyxl import Workbook

from yunyi_core.service import Service


def test_shortage_analysis_refuses_a_source_sheet_matching_two_roles(tmp_path, vault):
    def workbook(ambiguous):
        book = Workbook()
        orders = book.active
        orders.title = "订单及用量" if ambiguous else "订单"
        columns = ("order_id", "product", "quantity", "priority")
        values = ("O1", "P1", 2, 1)
        orders.append(columns + (("sku", "quantity_per") if ambiguous else ()))
        orders.append(values + (("A", 10) if ambiguous else ()))
        bom = book.create_sheet("正式 BOM")
        bom.append(("product", "sku", "quantity_per"))
        bom.append(("P1", "A", 1))
        out = BytesIO()
        book.save(out)
        return out.getvalue()

    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        def submit(ambiguous):
            files = [
                ("生产计划.xlsx", workbook(ambiguous)),
                ("库存.csv", b"lot_id,sku,on_hand,locked\nL1,A,1,0\n"),
                ("在途.csv", b"purchase_id,sku,quantity,eta,status\n"),
            ]
            workspace = app.handlers["chat.send"](text="分析缺料，截止 2026-12-12", structured_files=[
                {"name": name, "content_base64": b64encode(raw).decode()} for name, raw in files
            ])["structured"]
            deadline = monotonic() + 5
            while True:
                snapshot = app.handlers["structured.get"](id=workspace)["structuredAnalyses"][0]
                if snapshot["status"] != "loading" or monotonic() >= deadline:
                    return snapshot
                sleep(0.01)

        bad = submit(True)
        assert bad["status"] == "failed", bad["summary"]
        assert "生产计划.xlsx" in bad["summary"] and "订单及用量" in bad["summary"]
        assert "同时匹配订单、BOM" in bad["summary"]
        assert not bad["rows"] and not bad.get("export")

        good = submit(False)
        assert good["status"] == "complete", good["summary"]
        row, = good["rows"]
        assert row["values"] == {"orderId": "O1", "sku": "A", "required": 2, "allocated": 1, "shortage": 1}
        assert any(source["locator"] == "正式 BOM · 第 2 行" for source in row["evidence"])
        assert good["export"]
    finally:
        app.close()
