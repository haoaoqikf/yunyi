"""Generate real XLSX/CSV/PDF with synthetic transactions; never touches real books."""
from pathlib import Path
import runpy
import sys

tools = runpy.run_path(str(Path(__file__).with_name("supply-fixture.py")))


def make(directory):
    directory.mkdir(parents=True, exist_ok=True)
    xlsx, table, pdf = (tools[k] for k in ("xlsx", "table", "pdf"))
    xlsx(directory / "invoices.xlsx", "发票",
         ("invoice_id", "supplier_id", "supplier_name", "invoice_date", "amount"),
         ("INV-A1", "SUP-A", "同名供应商", "2026-11-04", 6000),
         ("INV-A2", "SUP-A", "同名供应商", "2026-11-12", 4000),
         ("INV-A1", "SUP-B", "同名供应商", "2026-11-07", 2000))
    ledger_header = ("account_id", "transaction_id", "supplier_id", "booked_date", "kind", "amount", "allocations")
    upper = ("BANK-A", "TX-100", "SUP-A", "2026-11-18", "payment", 9000, "INV-A1=6000|INV-A2=3000")
    table(directory / "ledger-a.csv", ledger_header, upper, upper,
          ("BANK-A", "FEE-1", "", "2026-11-30", "fee", "12.30", ""),
          ("BANK-A", "UNKNOWN-1", "SUP-C", "2026-11-30", "payment", "19.05", "INV-A1=19.05"))
    table(directory / "ledger-b.csv", ledger_header,
          ("BANK-B", "TX-100", "SUP-B", "2026-11-20", "payment", 2000, "INV-A1=2000"),
          ("BANK-B", "REF-1", "SUP-B", "2026-11-30", "refund", 200, "INV-A1=200"))
    pdf(directory / "refund.pdf", "account_id: BANK-B", "refund_id: REF-1",
        "received_date: 2026-12-01", "status: approved", "signed_by: Example Finance")
    return [str(directory / file) for file in ("invoices.xlsx", "ledger-a.csv", "ledger-b.csv", "refund.pdf")]


if __name__ == "__main__":
    for file in make(Path(sys.argv[1]).resolve()):
        print(file)
