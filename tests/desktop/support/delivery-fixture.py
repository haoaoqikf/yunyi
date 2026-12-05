"""隔离的 HTTP 模型/文件夹具。只给桌面交付场景使用。"""

import argparse
import json
from runpy import run_path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
from threading import Thread
from time import sleep

from yunyi_core.execution_trust import CAPABILITIES
from yunyi_core.storage import Store, save_setting

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "packages/core/tests"))
from fixtures.fake_provider import FakeProvider

PDF_BYTES = run_path(str(Path(__file__).with_name("seed-resources.py")))["pdf_bytes"]()

WATCH_SCRIPT = """[Console]::OutputEncoding=[Text.Encoding]::UTF8
Get-Content -LiteralPath (Join-Path $PSScriptRoot "sample.json") -Raw
"""

HTML = """<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>交付验收</title></head>
<body><h1>交付验收网页</h1><input id="n" value="2" type="number"><output id="result">4</output>
<script>const n=document.getElementById('n'); n.oninput=()=>{document.getElementById('result').textContent=n.value*n.value};</script>
</body></html>"""


VISUAL_HTML = """<!doctype html><html lang="zh"><meta charset="utf-8">
<title>电压演示</title><svg viewBox="0 0 240 100" width="240" height="100" role="img" aria-label="电压条">
<rect id="voltage" y="20" width="64" height="60" fill="#2869bb"/></svg>
<label style="display:block;margin-top:390px">电压 <input id="level" type="range" min="1" max="6" value="2"></label>
<script>level.oninput=()=>voltage.setAttribute('width', String(Number(level.value)*32));</script></html>"""


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--data-dir", required=True, type=Path)
    p.add_argument("--discovery", action="store_true")
    p.add_argument("--suggestions", action="store_true")
    p.add_argument("--progress", action="store_true")
    args = p.parse_args()
    data = args.data_dir.resolve()
    marker = data / "delivery-fixture.json"
    data.mkdir(parents=True, exist_ok=True)
    # 一条场景只在干净的临时数据库中运行，从不读取日常数据及凭据。
    if (data / "yunyi.sqlite3").exists() or marker.exists():
        p.error("交付验收必须使用全新的隔离数据目录")

    class PdfServer(BaseHTTPRequestHandler):
        downloads = 0

        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.path == "/releases" and args.discovery:
                body = (data / "releases.json").read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)
                return
            if self.path != "/delivery.pdf":
                self.send_error(404)
                return
            type(self).downloads += 1
            body = PDF_BYTES.replace(b"Yunyi PDF", f"Fixture {type(self).downloads}".encode())
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with ThreadingHTTPServer(("127.0.0.1", 0), PdfServer) as pdf:
        worker = Thread(target=pdf.serve_forever, daemon=True)
        worker.start()
        url = f"http://127.0.0.1:{pdf.server_port}/delivery.pdf"
        steps = [
            {"kind": "tool", "name": "create_web_artifact", "args": {"name": "delivery.html", "html": HTML}},
            {"kind": "text", "text": "网页已生成，可以预览。\n\n**校验代码：**\n\n```python\nfor i in range(2):\n    print(i)\n```"},
        ]
        for sequence in ("第一次", "第二次"):
            steps.extend([
                {"kind": "tool", "name": "download_file", "args": {"url": url}},
                {"kind": "text", "text": f"{sequence}下载完成。"},
            ])
        steps.extend([
            {"kind": "tool", "name": "create_web_artifact", "args": {
                "name": "voltage.html", "html": VISUAL_HTML, "inline_visual": True,
            }},
            {"kind": "text", "text": "可以拖动滑杆查看电压变化。"},
        ])
        if args.progress:
            def short_answer(_request):
                sleep(1.8)
                return {"kind": "text", "text": "收到首段正文。", "delay": 1.5}

            steps = [
                short_answer,
                {"kind": "tool", "name": "create_web_artifact", "args": {
                    "name": "voltage.html", "html": VISUAL_HTML, "inline_visual": True,
                }},
                # 保存网页后故意暂停增量流，确认用户可以在预览中操作并停止模型。
                {"kind": "text", "text": "这是随后补充的说明。", "delay": 60},
            ]
        if args.discovery:
            steps = [
                {"kind": "text", "text": "云仪可以用 OpenUI 逐步显示流程图。"},
                {"kind": "text", "text": "好的，我们换个话题。"},
                {"kind": "text", "text": "继续讨论云仪的流程图。"},
                {"kind": "text", "text": "星册可以用 Tauri 构建桌面界面。"},
            ]
            (data / "releases.json").write_text(json.dumps([
                {"draft": False, "prerelease": False, "tag_name": "v0.9.0", "name": "旧版",
                 "body": "Flowchart streaming", "published_at": "2026-01-01T00:00:00Z"}
            ]), encoding="utf-8")
        if args.suggestions:
            steps = [
                {"kind": "tool", "name": "read_computer_specs", "args": {}},
                {"kind": "text", "text": "本机物理内存占用 64%。"},
                {"kind": "tool", "name": "write_background_script", "args": {
                    "id": "recent-memory", "filename": "v1.ps1", "code": WATCH_SCRIPT,
                }},
                {"kind": "tool", "name": "save_background_task", "args": {
                    "id": "recent-memory", "name": "电脑物理内存观察", "script": "v1.ps1",
                    "schedule": {"kind": "interval", "seconds": 3600}, "delivery": "notification",
                }},
                {"kind": "text", "text": "内存观察已登记。"},
                {"kind": "tool", "name": "read_computer_specs", "args": {}},
                {"kind": "text", "text": "本机物理内存占用 68%。"},
                {"kind": "text", "text": "这是一条与内存无关的回答。"},
            ]
        with FakeProvider("openai", steps) as model:
            with Store(data).connect() as db:
                db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
                           ("delivery-test", "本机假供应商", "openai", model.base_url,
                            json.dumps([{"id": "fake", "context_window": 262144}])))
                save_setting(db, "model", {"id": "delivery-test", "model": "fake"})
                save_setting(db, "vault", "delivery-fixture")
                save_setting(db, "execution_trust", {"revision": 1, "granted": {
                    key: spec[0] for key, spec in CAPABILITIES.items()
                }})
            marker.write_text(json.dumps({"pdf": url, "watch_script": WATCH_SCRIPT if args.suggestions else None}),
                              encoding="utf-8")
            print("ready", flush=True)
            try:
                sys.stdin.read()
            finally:
                pdf.shutdown()


if __name__ == "__main__":
    main()
