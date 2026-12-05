"""由前端云仪标志生成 Windows ICO，支持无构建依赖的独立运行。"""

import argparse
import math
import re
import struct
import zlib
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "apps/desktop/src/design-system/icons/yunyi-mark.svg"
ICON_DIR = ROOT / "apps/desktop/src-tauri/icons"
GRAPHITE = (29, 44, 65)
SIZES = (16, 20, 24, 32, 40, 48, 64, 128, 256)


def mark():
    svg = ElementTree.parse(SOURCE).getroot()
    polygons = []
    for path in svg:
        # 母版只用白色闭合轮廓，支持绝对 M/L/C/Z。
        # 遇到未知命令直接构建失败，不输出损坏的图标。
        commands = re.findall(r"[A-Z][^A-Z]*", path.attrib["d"])
        points = []
        for command in commands:
            op, raw = command[0], command[1:]
            if op in ("M", "L"):
                x, y = map(float, raw.split())
                points.append((x, y))
            elif op == "C":
                ax, ay = points[-1]
                bx, by, cx, cy, dx, dy = map(float, raw.split())
                for step in range(1, 13):
                    t = step / 12
                    m = 1 - t
                    points.append((
                        m**3 * ax + 3 * m*m*t * bx + 3 * m*t*t * cx + t**3 * dx,
                        m**3 * ay + 3 * m*m*t * by + 3 * m*t*t * cy + t**3 * dy,
                    ))
            elif op != "Z" or raw.strip():
                raise ValueError(f"unsupported brand icon command: {command}")
        if commands[-1] != "Z" or len(points) < 3:
            raise ValueError("brand icon paths must be closed")
        polygons.append(points)
    return polygons


def icon_png(size, shape, *, optical=False):
    samples = 4
    side = size * samples
    scale = side / 32
    filled = bytearray(side * side)
    # 16px 更大的轮廓和对齐能保留两翼之间的缝，四倍采样抑制斜边锯齿。
    magnify = 1.07 if optical or size <= 20 else 1.0
    for points in shape:
        projected = [((16 + (x - 16) * magnify) * scale, (16 + (y - 16) * magnify) * scale)
                     for x, y in points]
        edges = tuple(zip(projected, projected[1:] + projected[:1]))
        for row in range(side):
            y = row + .5
            cuts = sorted(ax + (y - ay) * (bx - ax) / (by - ay)
                          for (ax, ay), (bx, by) in edges if min(ay, by) <= y < max(ay, by))
            for left, right in zip(cuts[::2], cuts[1::2]):
                x0, x1 = max(0, math.ceil(left - .5)), min(side, math.ceil(right - .5))
                filled[row * side + x0:row * side + x1] = b"\x01" * (x1 - x0)

    # 掩膜先在四倍分辨率绘制；预乘后降采样，透明边缘没有底色光晕。
    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            opaque = white = 0
            for sy in range(y * samples, (y + 1) * samples):
                for sx in range(x * samples, (x + 1) * samples):
                    px, py = sx / scale + .5 / scale, sy / scale + .5 / scale
                    if max(0, abs(px - 16) - 8)**2 + max(0, abs(py - 16) - 8)**2 <= 7.25**2:
                        opaque += 1
                        white += filled[sy * side + sx]
            raw.extend((
                *(round((v * (opaque - white) + 255 * white) / opaque) if opaque else 0 for v in GRAPHITE),
                round(255 * opaque / samples**2),
            ))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    return b"\x89PNG\r\n\x1a\n" + chunk(
        b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    ) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def ico(images):
    offset = 6 + 16 * len(images)
    header = struct.pack("<HHH", 0, 1, len(images))
    for size, data in images:
        header += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    return header + b"".join(data for _, data in images)


def generate(directory):
    directory.mkdir(parents=True, exist_ok=True)
    shape = mark()
    (directory / "icon.ico").write_bytes(ico([(size, icon_png(size, shape)) for size in SIZES]))
    # 托盘接口接收单张图片。用 32px 的小尺寸光学校正版兼顾高 DPI 与普通显示器。
    (directory / "tray.ico").write_bytes(ico([(32, icon_png(32, shape, optical=True))]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ICON_DIR)
    generate(parser.parse_args().output)
