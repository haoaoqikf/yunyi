"""Synthetic city attachments, no real addresses or service endpoints."""
import csv
import hashlib
import json
from pathlib import Path
import sys

from pypdf import PdfWriter


def make(root, variant=False):
    root.mkdir(parents=True, exist_ok=True)
    originals = {}
    for folder, pages in (("issued", 2), ("draft", 1)):
        sub = root / folder
        sub.mkdir()
        file = sub / "值班记录.pdf"
        writer = PdfWriter()
        for _ in range(pages):
            writer.add_blank_page(width=600, height=450)
        writer.add_metadata({"/Title": f"Synthetic city record: {folder}"})
        writer.write(file)
        originals[folder] = file
    names = ["东区", "南区", "北区", "西区", "长汀区", "星河区", "石埠区", "照林区", "灯桥区", "双堤区", "青坪区", "松港区"]
    pops = [140, 130, 120, 110, 105, 104, 102, 98, 97, 95, 92, 87]
    if variant:
        names[:3] = ["海一区", "海二区", "海三区"]
        pops[:2] = [143,127]
    prefix = "V" if variant else "D"
    plan = root / "city-drill.json"
    plan.write_text(json.dumps({"city": "海岚市", "issued": hashlib.sha256(originals["issued"].read_bytes()).hexdigest(),
        "shift": "2027-06-21 07:00", "dayActivity": 13600000,
        "lastShift": [{"title": "复核末班车", "owner": "交通值班室", "due": "2027-06-21 09:00", "status": "待确认"}],
        "districts": [{"id": f"{prefix}{i:02}", "name": name, "residents": pop * 10_000,
                       "reported": 0 if i == 1 else None if i == 2 else 4}
                      for i, (name,pop) in enumerate(zip(names,pops), 1)],
        "event": {"id": "RAIN42" if variant else "RAIN01", "zones": {f"{prefix}01": 8, f"{prefix}02": 6, f"{prefix}03": 4}},
        "shelters": [{"id": "S1", "seats": 600}, {"id": "S2", "seats": 400}],
        "services": ["交通", "供水", "医疗汇总", "环卫"]}, ensure_ascii=False), encoding="utf-8")
    files = [plan, originals["issued"], originals["draft"]]
    if not variant:
        inventory = root / "演练库存单.pdf"
        writer = PdfWriter()
        writer.add_blank_page(width=600, height=450)
        writer.add_metadata({"/Title":"Synthetic city stock evidence"})
        writer.write(inventory)
        files.append(inventory)
        tickets = root / "sample-tickets.csv"
        with tickets.open("w", newline="", encoding="utf-8") as output:
            writer=csv.writer(output)
            writer.writerow(("id","district","category"))
            for n in range(100000):
                writer.writerow((f"T{n+1:06}",f"D{n%12+1:02}","水务" if n%2 else "交通"))
        files.append(tickets)
    return files


if __name__ == "__main__":
    root = Path(sys.argv[1])
    for path in make(root) + make(root / "variant", variant=True):
        print(path)
