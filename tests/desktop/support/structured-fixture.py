"""本地流式夹具：等待浏览器观察当前块，再交付下一个块。"""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
import threading
import time

from yunyi_core.storage import Store, save_setting


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def fragments():
    panel = {
        "type": "panel",
        "title": "杠杆实验",
        "state": [{"name": "arm", "kind": "number", "label": "动力臂", "default": 2,
                   "min": 1, "max": 4, "step": 1, "unit": "米"}],
        "computed": [{"name": "effort", "expr": "60 / arm"}],
    }
    fig = {
        "type": "chart", "kind": "line", "title": "动力臂与所需力",
        "x": {"label": "倍率"},
        "series": [{"label": "作用力", "values": {
            "each": "x", "from": 1, "to": 6, "step": 1, "expr": "effort * x",
        }}],
    }
    metric = {"type": "metric", "label": "所需力", "value": {"expr": "effort"}}
    slider = {"type": "slider", "bind": "arm"}
    bar = {
        "type": "bar", "title": "三组配重", "x_label": "配重", "x_unit": "", "y_label": "重量",
        "y_unit": "牛", "categories": ["甲", "乙", "丙"],
    }
    return [
        '{"body":"动力臂越长，所需的力越小。","components":[',
        encode(panel)[:-1] + ',"layout":{"type":"vstack","children":[' + encode(fig) + ',',
        encode(metric) + ',' + encode(slider) + ',',
        '{"type":"text","text":"支点固定。"}]},"note":"忽略摩擦。"},' + encode(bar)[:-1] +
        ',"values":[3,6,',
        '9]}]}',
    ]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    data = parser.parse_args().data_dir.resolve()
    data.mkdir(parents=True)
    parts = fragments()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if not request.get("stream"):
                self.send_error(400)
                return
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.send_header("connection", "close")
            self.end_headers()

            def frame(delta, finish=None):
                body = {"id": "chatcmpl-progressive", "object": "chat.completion.chunk", "created": 0,
                        "model": "fake", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
                self.wfile.write(("data: " + encode(body) + "\n\n").encode())
                self.wfile.flush()

            try:
                for stage, part in enumerate(parts):
                    if stage:
                        deadline = time.monotonic() + 35
                        while not (data / f"advance-{stage}").exists() and time.monotonic() < deadline:
                            time.sleep(0.025)
                        if not (data / f"advance-{stage}").exists():
                            return
                    frame({"role": "assistant", "content": part})
                frame({}, "stop")
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
            except OSError:
                pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        origin = f"http://127.0.0.1:{server.server_port}"
        with Store(data).connect() as db:
            db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
                       ("delivery-test", "节点流式夹具", "openai", origin + "/v1",
                        encode([{"id": "fake", "context_window": 262144}])))
            save_setting(db, "model", {"id": "delivery-test", "model": "fake"})
            save_setting(db, "vault", "delivery-fixture")
        # 通用浏览器核心入口要求该记录，纯结构化场景不会下载 PDF。
        (data / "delivery-fixture.json").write_text(encode({"pdf": origin + "/delivery.pdf"}), encoding="utf-8")
        threading.Thread(target=server.serve_forever, daemon=True).start()
        print("ready", flush=True)
        sys.stdin.read()


if __name__ == "__main__":
    main()
