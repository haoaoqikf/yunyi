"""Generate small, fictional source files for the railway E2E."""
import hashlib
import json
from pathlib import Path
import sys

from pypdf import PdfWriter


def make(root, alternative=False):
    root.mkdir(parents=True, exist_ok=True)
    files = {}
    for revision, count in (("approved", 2), ("draft", 1)):
        folder = root / revision
        folder.mkdir()
        path = folder / "图纸.pdf"
        pdf = PdfWriter()
        for _ in range(count):
            pdf.add_blank_page(width=640, height=480)
        pdf.add_metadata({"/Title": revision})
        pdf.write(path)
        files[revision] = path
    plan = root / "rail-plan.json"
    prefix, distance = ("Q", 298) if alternative else ("P", 320)
    primary, downstream = f"{prefix}04", f"{prefix}05"
    plan.write_text(json.dumps({"distance": distance, "stations": [f"S{i:02}" for i in range(1, 15)],
                                "affected": primary, "handoff": downstream,
                                "dependent_packages": [primary, downstream], "impact": 21, "recovery": 13,
                                "approved_sha": hashlib.sha256(files["approved"].read_bytes()).hexdigest(),
                                "packages": [[f"{prefix}{i:02}", name] for i, name in enumerate(
                                    ["前期", "车站", "桥梁", "主隧道", "铺轨", "附属", "站房", "备品"], 1)]},
                               ensure_ascii=False), encoding="utf-8")
    return [plan, files["approved"], files["draft"]]


if __name__ == "__main__":
    root = Path(sys.argv[1])
    for file in make(root) + make(root / "alternative", alternative=True):
        print(file)
