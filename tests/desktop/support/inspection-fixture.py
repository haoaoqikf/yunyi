"""Write synthetic PDF drawings, PNG photos, and SHA-linked inspection records."""

import binascii
import hashlib
import json
import struct
import sys
import zlib
from pathlib import Path


ROOMS = [
    dict(id="main-bath", label="主卫", x=0, y=0, width=30, height=48),
    dict(id="second-bath", label="次卫", x=30, y=0, width=30, height=48),
    dict(id="kitchen", label="厨房", x=60, y=0, width=40, height=48),
    dict(id="living", label="客厅", x=0, y=48, width=60, height=52),
    dict(id="balcony", label="阳台", x=60, y=48, width=40, height=52),
]


def drawing(path, rooms):
    commands = ["0.96 0.96 0.96 rg", "0.2 0.2 0.2 RG", "1 w"]
    for room in rooms:
        commands.append("{} {} {} {} re B".format(
            36 + 5 * room["x"], 80 + 5 * (100 - room["y"] - room["height"]),
            5 * room["width"], 5 * room["height"]))
    content = "\n".join(commands).encode("ascii")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>",
        b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream",
    ]
    output = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, item in enumerate(objects, 1):
        offsets.append(len(output))
        output += f"{number} 0 obj\n".encode() + item + b"\nendobj\n"
    start = len(output)
    output += b"xref\n0 5\n0000000000 65535 f \n"
    output += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets)
    output += f"trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(output)
    return hashlib.sha256(output).hexdigest()


def photo(path, i):
    def chunk(kind, payload):
        return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", binascii.crc32(kind + payload))

    w, h = 144, 96
    rows = [b"\0" + bytes(
        (32 + 16 * i + (x % 17) if k == 0 else (140 + (y % 40) if k == 1 else 185 - i)) for x in range(w) for k in range(3)) for y in range(h)]
    payload = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
               + chunk(b"IDAT", zlib.compress(b"".join(rows))) + chunk(b"IEND", b""))
    path.write_bytes(payload)
    return hashlib.sha256(payload).hexdigest()


def make(directory):
    directory.mkdir(parents=True, exist_ok=True)
    draft, final = directory / "draft/plan.pdf", directory / "approved/plan.pdf"
    old_rooms = [{**r, "height": r["height"] - 2} for r in ROOMS]
    revisions = [
        {"version": "R1", "approved": False, "rooms": old_rooms, "sha256": drawing(draft, old_rooms)},
        {"version": "R2", "approved": True, "rooms": ROOMS, "sha256": drawing(final, ROOMS)},
    ]
    manifest = directory / "inspection.json"
    phases = ["main-bath", "main-bath", "second-bath", "kitchen", "living", "balcony", "living", None]
    names = ["门口收边", "排水口坡度", "地漏周边", "台面接缝", "墙面平整度", "栏杆固定", "踢脚线", "无定位观察"]
    findings = [{"id": f"Q{i}", "label": name, "criterion": f"检查项第 {i} 条：{name}，需要现场复核。",
                 "room": room} for i, (name, room) in enumerate(zip(names, phases), 1)]
    files, observations = [], []
    for i, room in enumerate(phases, 1):
        path = directory / f"initial-{i:02}.png"
        files.append(path)
        observations.append(dict(id=f"P{i}", sha256=photo(path, i), finding=f"Q{i}", room=room, stage="initial"))
    duplicate = directory / "duplicate.png"
    duplicate.write_bytes(files[0].read_bytes())
    observations.append({**observations[0], "id": "PDUP"})
    manifest.write_text(json.dumps(dict(schema="yunyi-inspection-v1", plans=revisions, findings=findings,
                                        photos=observations), ensure_ascii=False), encoding="utf-8")
    repairs, repaired_observations = [], []
    for j, (i, room) in enumerate([(1, "second-bath"), (6, "balcony")], 9):
        path = directory / f"repair-{i:02}.png"
        repairs.append(path)
        repaired_observations.append(dict(id=f"R{i}", sha256=photo(path, j), finding=f"Q{i}", room=room, stage="repair"))
    batch = directory / "repairs.json"
    batch.write_text(json.dumps(dict(schema="yunyi-inspection-v1", photos=repaired_observations)), encoding="utf-8")
    return {"initial": [draft, final, manifest, *files, duplicate], "repair": [batch, *repairs],
            "approvedSha": revisions[1]["sha256"]}


if __name__ == "__main__":
    print(json.dumps(make(Path(sys.argv[1]).resolve()), default=str, ensure_ascii=False))
