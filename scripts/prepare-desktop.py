"""从仓库根目录运行，准备 Tauri sidecar 和 Windows 图标。"""

import argparse
import os
import struct
import subprocess
import sys
import zlib
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "--target",
    choices=["x86_64-pc-windows-msvc", "x86_64-pc-windows-gnu"],
    default="x86_64-pc-windows-msvc",
    help="桌面宿主的 Rust 目标",
)
target = parser.parse_args().target
single_file = os.environ.get("YUNYI_CORE_ONEFILE") == "1"
host = root / "apps/desktop/src-tauri"
icons = host / "icons"
icons.mkdir(exist_ok=True)


# 从同心圆绘制应用图标，发布素材可由源码重复生成。
def chunk(kind, data):
    return (
        struct.pack(">I", len(data))
        + kind
        + data
        + struct.pack(">I", zlib.crc32(kind + data))
    )


images = []
for size in (16, 32, 48, 256):
    pixels = bytearray()
    for y in range(size):
        pixels.append(0)
        for x in range(size):
            distance = (
                ((x + 0.5) / size - 0.5) ** 2 + ((y + 0.5) / size - 0.5) ** 2
            ) ** 0.5
            pixels.extend(
                (235, 211, 166, 255)
                if 0.235 < distance < 0.28 or distance < 0.08
                else (39, 76, 69, 255)
                if distance < 0.49
                else (0, 0, 0, 0)
            )
    png = b"\x89PNG\r\n\x1a\n" + chunk(
        b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    )
    images.append(
        (size, png + chunk(b"IDAT", zlib.compress(pixels)) + chunk(b"IEND", b""))
    )
offset = 6 + 16 * len(images)
header = struct.pack("<HHH", 0, 1, len(images))
for size, data in images:
    header += struct.pack(
        "<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(data), offset
    )
    offset += len(data)
(icons / "icon.ico").write_bytes(header + b"".join(data for _, data in images))
subprocess.run(
    [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--distpath",
        str(host / "binaries" / "comparison" if single_file else host / "binaries"),
        "--workpath",
        str(root / "build/pyinstaller" / f"{target}-{'onefile' if single_file else 'onedir'}"),
        str(root / "packages/core/desktop.spec"),
    ],
    check=True,
)
