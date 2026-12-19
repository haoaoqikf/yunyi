"""Isolated real-core fixtures for the browser resource acceptance suite."""

import io
import json
import shutil
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

from runpy import run_path

fixtures = run_path(str(Path(__file__).with_name("seed-resources.py")))
HTML, png_bytes, pdf_three_pages = fixtures["HTML"], fixtures["png_bytes"], fixtures["pdf_three_pages"]
from yunyi_core.resources import Resources
from yunyi_core.storage import Store, message




data = Path(sys.argv[1])
store = Store(data)
resources = Resources(store)


def reply(body, refs=(), goal="验收预览"):
    with store.connect() as db:
        question = message(db, "用户", goal)
        answer = message(db, "云仪", body, reply_to=question, detail={"components": []})
    for ref in refs:
        resources.attach(answer, ref["id"], ref["version"])


if "--cache-pressure" in sys.argv:
    gallery = [
        resources.register(png_bytes(12 + i, 8), f"gallery-{i}.png", kind="image")
        for i in range(1, 11)
    ]
    links = "\n\n".join(f"![图库 {i}](resource:{ref['id']}/1)" for i, ref in enumerate(gallery, 1))
    reply("十张预览图。\n\n" + links, gallery)
    print(json.dumps({"gallery": [ref["id"] for ref in gallery]}))
    sys.exit(0)


if "--history-pagination" in sys.argv:
    for number in range(1, 53):
        body = "分页验收正文。"
        if number == 1:
            body = ('<!-- yunyi-report -->\n\n分页验收正文。\n\n'
                    '<!-- yunyi-figures:{"figures":["验收图"],"layout":"lead","takeaway":"实际结论保留。","note":"原说明保留。"} -->'
                    '\n\n```text\n<!-- yunyi-figures: 此行是代码示例 -->\n```')
        reply(body, goal=f"分页验收记录 {number:02d}")
    print(json.dumps({"historyPagination": True}))
    sys.exit(0)


if "--table-download" in sys.argv:
    content = "城市,营收\n上海,125\n杭州,85\n"
    table = resources.register(content.encode(), "营收明细.csv", kind="document")
    reply("这是供查阅的营收表。", (table,))
    print(json.dumps({"tableDownload": table["id"], "tableContent": content}))
    sys.exit(0)


image = resources.register(png_bytes(), "sample.png", kind="image")
reply(f"同一张图 ![正文图片](resource:{image['id']}/1)", (image,))
reply("图片卡片如下。", (image,))
big_image = resources.register(png_bytes(1800, 600), "wide-picture.png", kind="image")
reply(f"大图适配验收 ![宽幅验收图](resource:{big_image['id']}/1)", (big_image,))

broken_image = resources.register(b"not a PNG", "broken.png", kind="image")
reply("损坏图片如下。", (broken_image,))
broken_upload = resources.register(b"invalid uploaded PNG", "broken-upload.png", kind="image")
with store.connect() as db:
    upload = message(db, "用户", "发一张损坏的附件。")
resources.attach(upload, broken_upload["id"], broken_upload["version"])

pdf = resources.register(pdf_three_pages(), "three-pages.pdf", kind="pdf")
broken_pdf = resources.register(b"not a PDF", "broken.pdf", kind="pdf")
reply("PDF 卡片如下。", (pdf, broken_pdf), goal="三页报告预览")
web = resources.register(
    HTML.encode(), "calculator.html", kind="web", source_key="browser/resource-calculator"
)
new_web = resources.register(
    HTML.replace("复利计算器", "新版复利计算器").replace('value="10000"', 'value="30000"').encode(),
    "calculator.html", kind="web", source_key="browser/resource-calculator"
)
reply(f"旧版网页：[打开计算器](resource:{web['id']}/1)", (web,))
reply("新版网页卡片如下。", (new_web,))
demo = resources.register(
    HTML.replace("复利计算器", "内嵌复利演示")
    .replace('type="number" value="10000"', 'type="range" min="10000" max="35000" step="5000" value="10000"')
    .encode(),
    "inline-calculator.html", kind="web", inline_visual=True,
)
reply("在回复里操作复利演示。", (demo,))
wide = resources.register(
    b'<!doctype html><html lang="zh"><meta charset="utf-8"><title>Wide demo</title>'
    b'<main style="min-width:1120px"><h1>Wide demo</h1><input type="range"></main></html>',
    "wide-demo.html", kind="web", inline_visual=True,
)
reply("超宽演示应显示打开入口。", (wide,))
missing = resources.register(png_bytes(12, 8), "temporarily-missing.png", kind="image")
reply("暂时找不到的图片。", (missing,))
file = resources.root / missing["id"] / "1.bin"
file.rename(file.with_suffix(".saved"))
archive_bytes = io.BytesIO()
with ZipFile(archive_bytes, "w") as handle:
    handle.writestr("note.txt", "有原样保留的交付文件。")
archive = resources.register(archive_bytes.getvalue(), "delivery.zip", kind="document")
reply("压缩包原件如下。", (archive,))
document = resources.register("# 验收文档\n\n完整正文。\n\n[文档里的外链](https://example.test/note-source)".encode(), "note.md", kind="document")
reply("暂时找不到的 Markdown 文档。", (document,))
doc_file = resources.root / document["id"] / "1.bin"
doc_file.rename(doc_file.with_suffix(".saved"))
for name, contents in (("readme.txt", "纯文本完整内容。"), ("example.py", "def sample():\n    return 42\n")):
    ref = resources.register(contents.encode(), name)
    reply(f"可查看 {name}。", (ref,))

citation_ref = resources.register("\n\n".join(
    [f"原始资料段落 {i}。" for i in range(1, 29)] + ["第 29 段约定交付验收。"]
).encode(), "delivery-evidence.txt", kind="document")
reply(f"约定见[交付依据](resource:{citation_ref['id']}/1#p29)。", (citation_ref,))

# Generate an isolated two-second video only when a local encoder is available.
video_file = data / "sample.webm"
video_ok = False
if shutil.which("ffmpeg"):
    result = subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "color=c=0x3b6e60:s=160x120:d=2", "-c:v", "libvpx-vp9", "-threads", "1", str(video_file),
    ], capture_output=True)
    if result.returncode == 0:
        video = resources.register(video_file.read_bytes(), "sample.webm", kind="video")
        broken_video = resources.register(b"invalid webm", "invalid.webm", kind="video")
        reply(f"视频演示 ![播放视频](resource:{video['id']}/1)", (video,))
        reply(f"损坏视频 ![不可播放](resource:{broken_video['id']}/1)", (broken_video,))
        video_ok = True

reply("查看 [外部验收链接](https://example.test/yunyi-resource-audit)。")
print(json.dumps({"image": image["id"], "missing": missing["id"], "document": document["id"], "demo": demo["id"], "wide": wide["id"], "web": web["id"], "broken_pdf": broken_pdf["id"], "pdf": pdf["id"], "video": video_ok, "citation": citation_ref["id"], "archive": archive["id"]}))
