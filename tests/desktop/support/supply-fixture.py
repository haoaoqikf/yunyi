"""Build synthetic, real-format supply records. No external contact."""
import csv
from pathlib import Path
import sys

from openpyxl import Workbook


def xlsx(path, sheet, *rows):
    workbook = Workbook()
    workbook.active.title = sheet
    for row in rows:
        workbook.active.append(row)
    workbook.save(path)


def table(path, *rows):
    with path.open("w", encoding="utf-8", newline="") as stream:
        csv.writer(stream).writerows(rows)


def pdf(path, *lines):
    # A regular one-page selectable-text fixture; deliberately no filename
    # semantics and no cryptographic signature claim.
    text = "BT /F1 12 Tf 48 730 Td 17 TL " + " T* ".join(f"({line}) Tj" for line in lines) + " ET"
    content = text.encode("ascii")
    obj = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    data = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for i, item in enumerate(obj, 1):
        offsets.append(len(data))
        data += f"{i} 0 obj\n".encode() + item + b"\nendobj\n"
    xref = len(data)
    data += f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode()
    for offset in offsets[1:]:
        data += f"{offset:010d} 00000 n \n".encode()
    data += f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def make(directory):
    directory.mkdir(parents=True, exist_ok=True)
    xlsx(directory / "orders.xlsx", "Orders",
         ("order_id", "product", "quantity", "priority"),
         ("B", "P-2", 30, 2), ("A", "P-1", 60, 1))
    xlsx(directory / "bom.xlsx", "BOM",
         ("product", "sku", "quantity_per"), ("P-1", "M-1", 4), ("P-2", "M-1", 2))
    table(directory / "inventory.csv",
          ("lot_id", "sku", "on_hand", "locked"),
          ("LOT-1", "M-1", 160, 40), ("LOT-2", "M-ALT", 30, 0), ("LOT-3", "M-DRAFT", 20, 0))
    table(directory / "purchasing.csv",
          ("purchase_id", "sku", "quantity", "eta", "status"),
          ("PO-17", "M-1", 40, "2026-12-11", "confirmed"),
          ("PO-17", "M-1", 40, "2026-12-11", "confirmed"),
          ("PO-18", "M-1", 70, "2026-12-19", "confirmed"),
          ("PO-19", "M-1", 15, "2026-12-10", "draft"))
    pdf(directory / "signed" / "approval.pdf", "approval_id: AP-001", "sku: M-1",
        "substitute: M-ALT", "status: approved", "signed_by: Example QA")
    pdf(directory / "draft" / "approval.pdf", "approval_id: AP-001", "sku: M-1",
        "substitute: M-DRAFT", "status: draft", "signed_by: unsigned")
    return [
        str(directory / path) for path in ("orders.xlsx", "bom.xlsx", "inventory.csv", "purchasing.csv",
                                          "signed/approval.pdf", "draft/approval.pdf")
    ]


if __name__ == "__main__":
    for file in make(Path(sys.argv[1]).resolve()):
        print(file)
