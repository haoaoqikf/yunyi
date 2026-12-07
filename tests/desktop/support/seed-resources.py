"""为桌面资源验收准备隔离数据：图片、PDF、网页和视频及对应回复。"""

import argparse
import shutil
import struct
import subprocess
import sys
import zlib
from pathlib import Path

from yunyi_core.resources import Resources
from yunyi_core.storage import Store, message


def png_bytes(width=96, height=64):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(
            ">I", zlib.crc32(kind + data)
        )

    raw = b"".join(b"\x00" + bytes((59, 110, 96)) * width for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def pdf_bytes():
    stream = b"BT /F1 24 Tf 24 120 Td (Yunyi PDF) Tj ET"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] "
        b"/Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for index, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % index + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n" % (len(objects) + 1)
    out += b"0000000000 65535 f \n"
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += (
        b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n"
        % (len(objects) + 1, xref)
    )
    return bytes(out)


def pdf_three_pages(colors=(b"1 0 0", b"0 0 1", b"0 1 0"), captions=(b"", b"", b"")):
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>",
    ]
    for stream in (6, 7, 8):
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] "
            f"/Contents {stream} 0 R /Resources << /Font << /F1 9 0 R >> >> >>".encode()
        )
    for color, caption in zip(colors, captions, strict=True):
        stream = color + b" rg 10 10 280 180 re f"
        if caption:
            stream += b"\n1 1 1 rg BT /F1 12 Tf 22 166 Td (" + caption + b") Tj ET"
        objects.append(b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream))
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    result = bytearray(b"%PDF-1.4\n")
    offsets = []
    for idx, obj in enumerate(objects, 1):
        offsets.append(len(result))
        result += b"%d 0 obj\n%s\nendobj\n" % (idx, obj)
    xref = len(result)
    result += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    result += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    result += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)
    return bytes(result)


HTML = """<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><title>复利计算器</title>
<style>body{font-family:system-ui;padding:24px;color:#243} input{width:120px}</style>
<h1>复利计算器</h1>
<p>预计最终资产：<strong id="result">¥0</strong></p>
<label>初始本金 <input id="principal" type="number" value="10000"></label>
<label>投资年限 <input id="years" type="number" value="20"></label>
<script>
const principal = document.getElementById("principal");
const years = document.getElementById("years");
function render() {
  const value = Number(principal.value) * Math.pow(1.08, Number(years.value));
  document.getElementById("result").textContent = "¥" + Math.round(value).toLocaleString();
  window.parent.postMessage({ type: "yunyi.params", params: {
    principal: Number(principal.value), years: Number(years.value),
  } }, "*");
}
principal.addEventListener("input", render);
years.addEventListener("input", render);
window.addEventListener("message", (event) => {
  if (event.data && event.data.type === "yunyi.restore") {
    if (event.data.params.principal) principal.value = event.data.params.principal;
    if (event.data.params.years) years.value = event.data.params.years;
    render();
  }
});
render();
</script>
</html>
"""


def ffmpeg():
    found = shutil.which("ffmpeg")
    if found:
        return found
    candidate = (
        Path.home() / "AppData/Local/Microsoft/WinGet/Links/ffmpeg.exe"
    )
    return str(candidate) if candidate.exists() else None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", required=True)
    parser.add_argument("--workspace", default="")
    args = parser.parse_args()
    store = Store(Path(args.data_dir))
    resources = Resources(store)

    image = png_bytes()
    pdf = pdf_bytes()
    work = Path(args.workspace or Path(args.data_dir) / "work")
    work.mkdir(parents=True, exist_ok=True)
    video_path = work / "sample.mp4"
    executable = ffmpeg()
    video = None
    if executable:
        result = subprocess.run(
            [
                executable, "-y", "-loglevel", "error", "-f", "lavfi",
                "-i", "color=c=0x3b6e60:s=160x120:d=1", "-pix_fmt", "yuv420p",
                "-movflags", "+faststart", str(video_path),
            ],
            capture_output=True,
        )
        if result.returncode == 0:
            video = video_path.read_bytes()

    with store.connect() as db:
        media = message(db, "用户", "看一下这张图片和 PDF")
    image_ref = resources.register_for_message(media, image, "sample.png", kind="image")
    pdf_ref = resources.register_for_message(media, pdf, "sample.pdf", kind="pdf")
    with store.connect() as db:
        reply_id = message(db, "云仪", "图片和 PDF 如下。", reply_to=media, detail={"components": []})
    for ref in (image_ref, pdf_ref):
        resources.attach(reply_id, ref["id"], ref["version"])

    with store.connect() as db:
        web = message(db, "用户", "打开复利计算器")
    web_ref = resources.register_for_message(
        web, HTML.encode("utf-8"), "calculator.html", kind="web"
    )
    with store.connect() as db:
        web_reply = message(
            db, "云仪", "已创建可交互的复利计算器。", reply_to=web, detail={"components": []}
        )
    resources.attach(web_reply, web_ref["id"], web_ref["version"])

    if video is not None:
        with store.connect() as db:
            clip = message(db, "用户", "播放测试视频")
        video_ref = resources.register_for_message(
            clip, video, "sample.mp4", kind="video"
        )
        with store.connect() as db:
            clip_reply = message(
                db, "云仪", "视频如下。", reply_to=clip, detail={"components": []}
            )
        resources.attach(clip_reply, video_ref["id"], video_ref["version"])

    with store.connect() as db:
        query = message(db, "用户", "打开网页说明")
        message(db, "云仪", "查看 [项目说明页](https://example.com/)。",
                reply_to=query, detail={"components": []})

    print("seeded")


if __name__ == "__main__":
    sys.exit(main())
