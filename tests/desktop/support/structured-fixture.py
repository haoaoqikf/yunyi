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
                   "min": 1, "max": 4, "step": 1, "unit": "米"},
                  {"name": "assist", "kind": "boolean", "label": "启用助力", "default": False},
                  {"name": "load", "kind": "select", "label": "负载档位", "default": 60,
                   "options": [{"value": 60, "label": "标准负载"}, {"value": 90, "label": "高负载"}]}],
        "computed": [{"name": "effort", "expr": "if(assist, load / arm / 2, load / arm)"}],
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
    bar = {"type": "panel", "title": "三组配重", "layout": {
        "type": "chart", "kind": "bar", "x": {"label": "配重"},
        "y": {"label": "重量", "unit": "牛"}, "categories": ["甲", "乙", "丙"],
    }}
    diagram = {"type": "panel", "title": "目录决策", "layout": {
        "type": "diagram", "kind": "flow",
        "nodes": [{"id": "a", "label": "存在项目目录？", "shape": "decision"},
                  {"id": "b", "label": "使用项目目录"},
                  {"id": "c", "label": "使用默认目录"}],
        "edges": [{"from": "a", "to": "b", "label": "是"},
                  {"from": "a", "to": "c", "label": "否"}],
    }}
    comparison = {"type": "panel", "title": "核对时间", "layout": {
        "type": "table", "title": "核对时间", "columns": ["选项", "耗时"],
        "rows": [["项目", "10"], ["默认", "2"]],
    }}
    details = {"type": "panel", "title": "下一步", "layout": {
        "type": "disclosure", "items": [{"label": "核对选择", "detail": "看本次保存的位置。"}],
    }}
    engineering = {"type": "panel", "title": "工程资料", "layout": {"type": "vstack", "children": [
        {"type": "diagram", "kind": "gantt", "title": "样例排期",
         "nodes": [{"id": "schema", "label": "协议", "start": "2026-12-01", "end": "2026-12-01", "progress": 100},
                   {"id": "ui", "label": "界面", "start": "2026-12-02", "end": "2026-12-05", "progress": 50}],
         "edges": [{"from": "schema", "to": "ui", "label": "先冻结协议"}]},
        {"type": "diagram", "kind": "er", "title": "消息与图块",
         "nodes": [{"id": "message", "label": "消息", "attributes": [{"name": "id", "key": "primary"}]},
                   {"id": "visual", "label": "图块", "attributes": [{"name": "message_id", "key": "foreign"}]}],
         "edges": [{"from": "message", "to": "visual", "label": "包含",
                    "from_cardinality": "1", "to_cardinality": "0..*"}]},
    ]}}
    engineering["layout"]["children"].append({
        "type": "group", "title": "操作时间线", "children": [
            {"type": "timeline", "select": "item", "items": [
                {"time": "09:00", "label": "开始检查"}, {"time": "10:00", "label": "完成检查"},
            ]},
        ],
    })
    return [
        ('## 杠杆实验原理', '\n\n**动力臂越长，所需的力越小。'),
        '**2 倍力臂作为示例。\n\n[参考资料](https://example.',
        'org/reference)\n\n| 参数 | 含义 |\n| --- | --- |\n| 动力臂 | 力臂长度 |\n\n',
        '{"component":' + encode(panel)[:-1] + ',"layout":{"type":"vstack","children":[' + encode(fig) + ',',
        encode(metric) + ',' + encode(slider) + ',' +
        encode({"type": "toggle", "bind": "assist"}) + ',' + encode({"type": "select", "bind": "load"}) + ',',
        '{"type":"text","text":"支点固定。"}]},"note":"忽略摩擦。"}}\n\n下面比较三组配重。\n\n'
        + '{"component":' + encode(bar)[:-2] + ',"series":[{"label":"重量","values":[3,6,',
        '9]}]}}}\n\n再看保存目录的分支。\n\n'
        + encode({"component": diagram}) + '\n\n' + encode({"component": comparison}) + '\n\n'
        + encode({"component": details}) + '\n\n'
        + encode({"body": "最后核对选中的目录。", "component": engineering, "tail": "图后的说明仍按原顺序显示。"}),
    ]


def approved_design(*, missing=False):
    years = list(range(21))
    chart = {
        "type": "chart", "kind": "line", "title": "资产增长趋势",
        "x": {"label": "投资年限", "unit": "年"}, "y": {"label": "期末资产", "unit": "万元"},
        "categories": [f"第 {year} 年" for year in years],
        "series": [
            {"label": f"年化 {rate}%", "values": [round(10 * (1 + rate / 100) ** year, 4) for year in years]}
            for rate in (5, 7)
        ],
    }
    if missing:
        chart["series"][0]["values"][10] = None
    return [encode({"component": {"type": "panel", "title": "复利对比", "layout": chart}}) +
            "\n\n### 为什么差距越拉越大？\n\n每年的收益都会计入下一年的本金。\n\n按固定年化收益率计算，不追加投入，不计税费。"]


def interactive_compound():
    chart = {
        "type": "chart", "kind": "line", "title": "调整年限后的资产",
        "x": {"label": "投资年限", "unit": "年"}, "y": {"label": "期末资产", "unit": "万元"},
        "select": "point",
        "series": [{"label": f"年化 {rate}%", "values": {
            "each": "year", "from": 0, "to": {"expr": "years"}, "step": 1,
            "expr": f"10 * 1.0{rate} ^ year",
        }} for rate in (5, 7)],
    }
    panel = {
        "type": "panel", "title": "复利年限试算",
        "state": [{"name": "years", "kind": "number", "label": "投资年限",
                   "default": 20, "min": 10, "max": 30, "step": 1, "unit": "年"}],
        "layout": {"type": "vstack", "children": [
            chart, {"type": "slider", "bind": "years"},
            {"type": "table", "title": "已知年份明细", "select": "row", "columns": ["年份", "年化 7% 的余额"],
             "rows": [["0 年", "10"], ["5 年", "14.03"], ["10 年", "19.67"]]},
        ]},
    }
    return ["先看同一笔本金在两个利率下的走势。\n\n" + encode({"component": panel}) +
            "\n\n拖动年限后，曲线和期末读数会随之更新。"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--approved-design", action="store_true")
    parser.add_argument("--progressive", action="store_true")
    parser.add_argument("--openui-check", action="store_true")
    args = parser.parse_args()
    data = args.data_dir.resolve()
    data.mkdir(parents=True)
    progressive_parts = fragments()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if (request.get("model") == "acceptance-test-model" and not request.get("stream")
                    and "请回复 OK。" in json.dumps(request, ensure_ascii=False)):
                assert self.headers.get("Authorization") == "Bearer acceptance-fixture-key"
                response = encode({"id":"probe", "object":"chat.completion", "created":0,
                                   "model":"acceptance-test-model", "choices":[{"index":0,
                                   "finish_reason":"stop", "message":{"role":"assistant", "content":"OK"}}]}).encode()
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(response)))
                self.end_headers()
                self.wfile.write(response)
                (data / "provider-probe-verified").touch()
                return
            if not request.get("stream"):
                self.send_error(400)
                return
            messages = request.get("messages", [])
            text = encode(messages)
            user_text = encode(next((msg["content"] for msg in reversed(messages) if msg["role"] == "user"), ""))
            parts = approved_design(missing="缺失一个中点" in text) if args.approved_design else progressive_parts
            if args.approved_design and "可调年限的复利试算" in user_text:
                parts = interactive_compound()
            tool = next((item["function"]["name"] for item in request.get("tools", [])
                         if item["function"]["name"] in {"deliver_flowchart", "deliver_line_chart", "deliver_bar_chart", "deliver_table"}), None)
            if args.approved_design and tool == "deliver_line_chart":
                panel, tail = parts[0].split("\n\n", 1)
                chart = json.loads(panel)["component"]["layout"]
                parts = [encode({"body": "", "title": chart["title"], "unit": chart["y"]["unit"],
                                 "categories": chart["categories"], "series": chart["series"], "tail": tail})]
            if args.openui_check and tool == "deliver_line_chart":
                parts = ['{"body":"## 对照记录的趋势","title":"每月记录","unit":"项",'
                         '"categories":["一月","二月","三月"],"series":[{"label":"合计","values":[1,4,6]}]',
                         ',"tail":"三月记录最多。"}']
            if args.openui_check and tool == "deliver_table":
                parts = [encode({"body": "先核对目录。", "title": "保存位置", "columns": ["情况", "去向"],
                                 "rows": [["指定项目", "项目目录"], ["未指定", "默认目录"]], "tail": "结果可以排序。"})]
            if args.openui_check and tool == "deliver_flowchart":
                parts = ['{"body":"## 目录选择","title":"保存目录","lanes":1,"nodes":[',
                         '{"id":"work","label":"已有工作目录？","rank":0,"lane":0,"shape":"decision"},',
                         '{"id":"fallback","label":"使用默认',
                         '目录","rank":1,"lane":0,"shape":"terminal"}],"edges":[',
                         '{"source":"work","target":"fallback","label":"否"}',
                         '],"tail":"没有工作目录时直接用默认目录。"}']
                if "从需求到成图" in user_text:
                    parts = [encode({
                        "body": "先判断是否需要用图，再决定呈现形式。",
                        "title": "从需求到成图的流程", "lanes": 3,
                        "nodes": [
                            {"id": key, "label": label, "rank": rank, "lane": lane, "shape": shape}
                            for key, label, rank, lane, shape in (
                                ("request", "收到需求", 0, 1, "terminal"),
                                ("needs", "需要用图说明趋势、比较、构成或流程吗？", 1, 1, "decision"),
                                ("data", "数据齐备吗？", 2, 1, "decision"),
                                ("text", "直接用文字回答", 2, 2, "terminal"),
                                ("fill", "补充数据或标记缺失", 3, 0, "process"),
                                ("type", "选择图形类型", 3, 1, "process"),
                                ("deliver", "在对话中交付", 4, 1, "terminal"),
                            )
                        ],
                        "edges": [
                            {"source": a, "target": b, "label": label}
                            for a, b, label in (("request", "needs", None), ("needs", "data", "是"),
                                                ("needs", "text", "否"), ("data", "type", "是"),
                                                ("data", "fill", "否"), ("fill", "data", "补齐后复核"),
                                                ("type", "deliver", None))
                        ],
                        "tail": "有足够信息再用图；不需要时就直接回答。",
                    })]
                if "中途停止流程图" in user_text:
                    parts[0] = parts[0].replace("保存目录", "中途停止示例")
                if "坏格式流程图" in user_text:
                    broken = {"body":"流程说明仍可阅读。","title":"格式错误的测试图","lanes":1,
                                     "nodes":[{"id":"a","label":"起点","rank":0,"lane":0,"shape":"terminal"},
                                              {"id":"b","label":"终点","rank":1,"lane":0,"shape":"terminal"}],
                                      "edges":[{"source":"a","target":"b"}], "tail":""}
                    if "悬空连线" in user_text:
                        broken["edges"][0]["target"] = "missing"
                    if "非法形状" in user_text:
                        broken["nodes"][0]["shape"] = "start"
                    if "重复节点" in user_text:
                        broken["nodes"].append({"id":"a","label":"重复起点","rank":2,"lane":0,"shape":"process"})
                    if "重复连线" in user_text:
                        broken["edges"].append(broken["edges"][0].copy())
                    if "额外字段" in user_text:
                        broken["metadata"] = {"internal":"只用于检查有没有泄漏"}
                    if "参数截断" in user_text:
                        parts = [encode(broken)[:encode(broken).index('"edges"') + 7]]
                    else:
                        parts = [encode(broken)]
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
                if tool == "deliver_flowchart" and "坏格式流程图" in user_text:
                    # 供应商甚至可能把参数误发到正文；专用回合也不能照显。
                    frame({"role": "assistant", "content": '{"component":"只用于检查有没有泄漏"}'})
                for stage, part in enumerate(parts):
                    if stage or args.progressive:
                        deadline = time.monotonic() + 35
                        while not (data / f"advance-{stage}").exists() and time.monotonic() < deadline:
                            time.sleep(0.025)
                        if not (data / f"advance-{stage}").exists():
                            return
                    for chunk in (part,) if isinstance(part, str) else part:
                        if tool and (args.openui_check or args.approved_design):
                            call = {"index": 0, "function": {"arguments": chunk}}
                            if stage == 0:
                                call.update({"id": "call_visual", "type": "function"})
                                call["function"]["name"] = tool
                            frame({"role": "assistant", "tool_calls": [call]})
                        else:
                            frame({"role": "assistant", "content": chunk})
                    if tool and (args.openui_check or args.approved_design):
                        (data / f"visual-sent-{stage}").touch()
                frame({}, "tool_calls" if tool and (args.openui_check or args.approved_design) else "stop")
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
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            print("ready", flush=True)
            sys.stdin.read()
        finally:
            # Stop polling before the context closes the socket on Windows.
            server.shutdown()
            worker.join()


if __name__ == "__main__":
    main()
