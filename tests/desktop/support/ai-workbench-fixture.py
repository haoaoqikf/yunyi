"""Small, synthetic source packet for real desktop visual acceptance."""
import hashlib
import json
from pathlib import Path
import runpy
import sys
from pypdf import PdfWriter

def make(root):
    root.mkdir(parents=True, exist_ok=True)
    report = root / "容量样本.pdf"
    writer = PdfWriter()
    for _ in range(3):
        writer.add_blank_page(width=640, height=480)
    writer.add_metadata({"/Title": "Synthetic capacity evidence"})
    writer.write(report)
    plan = root / "sandbox-projects.json"
    plan.write_text(json.dumps({
        "sha": hashlib.sha256(report.read_bytes()).hexdigest(),
        "batches": [{"id": "alpha", "label": "北区一期", "publication": "2026-06-01", "year": 2027, "nominal": 100, "status": "已确认", "region": "north"},
                    {"id": "beta", "label": "南区扩建", "publication": "2026-09-01", "year": 2029, "nominal": 40, "status": "规划", "region": "south"},
                    {"id": "gamma", "label": "未公开项目", "publication": "2027-02-01", "year": 2027, "nominal": 300, "status": "已确认", "region": "south"}],
        "power": 70,
    }, ensure_ascii=False), encoding="utf-8")
    return [plan, report]

if __name__ == "__main__":
    root = Path(sys.argv[1])
    other = runpy.run_path(str(Path(__file__).with_name("supply-fixture.py")))["make"]
    for file in make(root) + other(root / "separate-supply"):
        print(file)
