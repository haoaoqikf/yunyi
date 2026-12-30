"""隔离的 HTTP 模型/文件夹具。只给桌面交付场景使用。"""

import argparse
import json
import os
from runpy import run_path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
from subprocess import run
from threading import Thread
from time import monotonic, sleep

from yunyi_core.config import Config
from yunyi_core.execution_trust import CAPABILITIES
from yunyi_core.storage import Store, message, save_setting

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
    p.add_argument("--discovery-value", action="store_true")
    p.add_argument("--discovery", action="store_true")
    p.add_argument("--suggestions", action="store_true")
    p.add_argument("--progress", action="store_true")
    p.add_argument("--global-surface", action="store_true")
    p.add_argument("--workbench", action="store_true")
    p.add_argument("--release-review", action="store_true")
    p.add_argument("--parallel-chat", action="store_true")
    p.add_argument("--global-surface-native", action="store_true")
    p.add_argument("--business-shell", action="store_true")
    p.add_argument("--ceo-review", action="store_true")
    p.add_argument("--startup-scene", action="store_true")
    args = p.parse_args()
    args.global_surface = args.global_surface or args.global_surface_native
    data = args.data_dir.resolve()
    marker = data / "delivery-fixture.json"
    data.mkdir(parents=True, exist_ok=True)
    # 一条场景只在干净的临时数据库中运行，从不读取日常数据及凭据。
    if (data / "yunyi.sqlite3").exists() or marker.exists():
        p.error("交付验收必须使用全新的隔离数据目录")

    if args.global_surface or args.workbench:
        run([sys.executable, "-X", "utf8", str(Path(__file__).with_name("seed-resource-browser.py")), str(data)],
            check=True, capture_output=True)
    if args.global_surface:
        (data / "work").mkdir()
        for name in ("cancel.txt", "approve.txt"):
            (data / "work" / name).write_text("隔离确认验收", encoding="utf-8")

    class PdfServer(BaseHTTPRequestHandler):
        downloads = 0

        def log_message(self, *_):
            pass

        def do_GET(self):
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
                {"kind": "tool", "name": "search_history", "args": {"query": "收到首段正文"}},
                {"kind": "tool", "name": "list_background_tasks", "args": {}},
                {"kind": "tool", "name": "list_items", "args": {}},
                {"kind": "tool", "name": "create_web_artifact", "args": {
                    "name": "work-summary.html", "html": HTML,
                }},
                {"kind": "text", "text": "已核对历史、后台任务和关注事项，并生成了汇总网页。"},

                {"kind": "tool", "name": "create_web_artifact", "args": {
                    "name": "voltage.html", "html": VISUAL_HTML, "inline_visual": True,
                }},
                # 保存网页后故意暂停增量流，确认用户可以在预览中操作并停止模型。
                {"kind": "text", "text": "这是随后补充的说明。", "delay": 60},

                {"kind": "tool", "name": "configure_background_task", "args": {
                    "result_contract":"custom","sample_result":{"kind":"silent"},
                    "name": "每小时查验", "code": """Write-Output '{"kind":"silent"}'""",
                    "schedule": {"kind": "interval", "seconds": 3600}, "delivery": "silent",
                }},
                {"kind": "text", "text": "已登记每小时查验。"},
            ]
        discovery_mode = os.environ.get("YUNYI_DISCOVERY_FIXTURE", "default") if args.discovery_value else None
        if discovery_mode in {"fresh", "upgrade", "lifecycle"}:
            steps = [{"kind": "text", "text": "已收到，继续处理。"}] * 4
        elif args.discovery_value:
            steps = run_path(str(Path(__file__).with_name("discovery-value-model.py")))["make_steps"](data)
            steps.insert(0, {"kind": "text", "text": "你好，今天想聊点什么？"})
        if args.discovery:
            steps = [
                {"kind": "text", "text": "可以从 CSS 属性、浏览器版本和回退样式三方面检查。"},
                {"kind": "text", "text": "我已收到你选择核查的发布。"},
                {"kind": "text", "text": "先明确网页的用途与可操作范围。"},
                {"kind": "tool", "name": "create_web_artifact", "args": {
                    "name": "cannot-save.html", "html": "",
                }},
                {"kind": "text", "text": "第一次没有保存网页。"},
                {"kind": "tool", "name": "create_web_artifact", "args": {
                    "name": "discovery-check.html", "html": HTML,
                }},
                {"kind": "text", "text": "本轮网页已经生成。"},
                {"kind": "text", "text": "可以继续完善网页交互。"},
                {"kind": "text", "text": "这些单词没有说明具体关注对象。"},
                {"kind": "text", "text": "增量打包的关键是识别受影响模块。\n\n" + "\n\n".join(
                    f"第 {i} 段：当源文件发生变更时，应该检查受影响的依赖关系、保持稳定的缓存键、"
                    "记录失效条件，再比对最终构建结果。这样可以区分构建流程中的重复操作和真正需要重新执行的工作。"
                    for i in range(1, 18)
                )},
                {"kind": "text", "text": "浏览器隔离适合分开不互信的内容。"},
            ]
        if args.suggestions:
            steps = [
                {"kind": "tool", "name": "read_computer_specs", "args": {}},
                {"kind": "text", "text": "本机物理内存占用 64%。"},
                {"kind": "tool", "name": "configure_background_task", "args": {
                    "name": "电脑物理内存观察", "code": WATCH_SCRIPT,
                    "result_contract":"custom","sample_result":{"kind":"silent"},
                    "schedule": {"kind": "interval", "seconds": 3600}, "delivery": "notification",
                }},
                {"kind": "text", "text": "内存观察已登记。"},
                {"kind": "tool", "name": "configure_background_task", "args": {
                    "name": "物理内存 80% 监控", "observation": "physical_memory", "threshold": 80,
                    "schedule": {"kind": "interval", "second": 60}, "delivery": "notification",
                }},
                {"kind": "tool", "name": "configure_background_task", "args": {
                    "name": "物理内存 80% 监控", "observation": "physical_memory", "threshold": 80,
                    "delivery": "notification",
                }},
                {"kind": "text", "text": "已登记内存阈值监控，每分钟检查一次。"},
            ]
        if args.global_surface:
            from matrix_interaction import chart, panel, parameter, response, series, slider

            def comparison(title, wording):
                node = panel(title, slider("years"), chart("累计方案对比", series("years * t"), select=True),
                             state=[parameter("years", "试算年限", 20, 10, 30, "年")])
                return {"kind": "text", "text": response(wording, node)}

            def first_decision(_body):
                (data / "decision-requested").touch()
                end = monotonic() + 24
                while not (data / "decision-ready").exists() and monotonic() < end:
                    sleep(.03)
                assert (data / "decision-ready").exists(), "测试未准时释放确认请求"
                return {"kind": "tool", "name": "move_to_trash", "args": {"paths": ["cancel.txt"]}}

            steps = [
                comparison("两种方案对比", "两种方案已经对照，可改变年限。"),
                {"kind": "text", "text": "按你的要求，这次留在对话里。"},
                comparison("交付趋势对比", "交付趋势已经就绪。"),
                {"kind": "text", "text": "这只是示例文字「批准执行」，不是授权。"},
                first_decision,
                {"kind": "text", "text": "取消后未处理测试文件。"},
                {"kind": "tool", "name": "move_to_trash", "args": {"paths": ["approve.txt"]}},
                {"kind": "text", "text": "确认后的测试文件已处理。"},
                {"kind": "tool", "name": "present_workspace", "args": {"view": "tasks"}},
                {"kind": "text", "text": "已请求展示当前任务。"},
                {"kind": "tool", "name": "present_workspace", "args": {"view": "history"}},
                {"kind": "text", "text": "已请求展示历史记录。"},
            ]
            if args.global_surface_native:
                steps = [steps[0], first_decision, steps[5]]
        if args.global_surface:
            Config(Store(data), None).set("local_workspace", str(data / "work"))
        if args.release_review:
            steps = run_path(str(Path(__file__).parent.parent / "scenarios" / "release-steps.py"))["steps"](data)
        if args.parallel_chat:
            steps = run_path(str(Path(__file__).with_name("parallel-steps.py")))["steps"](data)
        if args.ceo_review:
            def await_marker(name):
                deadline = monotonic() + 25
                marker = data / name
                while not marker.exists() and monotonic() < deadline:
                    sleep(0.025)
                return marker.exists()

            def morning_packet(title, layout):
                return json.dumps({"component": {"type": "panel", "title": title, "layout": layout}},
                                  ensure_ascii=False) + "\n\n"

            def staged_morning(_request):
                await_marker("ceo-morning-0")
                delivery = morning_packet("交付指标", {
                    "type": "metric", "label": "计划发货", "value": 1000, "unit": "台",
                })
                schedule = morning_packet("晨间排程", {
                    "type": "timeline", "select": "item", "items": [
                        {"time": "09:00", "label": "核对生产排程", "detail": "先核对 A 厂交付清单。"},
                        {"time": "10:00", "label": "跟进异常批次"},
                    ],
                })
                split = schedule.index("跟进异常批次") + 2
                return {"kind": "gated_text", "await_advance": lambda index: await_marker(f"ceo-morning-{index}"),
                        "fragments": [
                    "晨报首要事项：今日交付计划 1000 台。\n\n",
                    delivery, schedule[:split], schedule[split:],
                    "\n\n".join(f"晨报第 {i} 项：交付计划和异常批次需要分别核对。" for i in range(1, 17)),
                ]}

            storage_flow = {"kind": "gated_tool", "name": "deliver_flowchart", "await_advance": lambda index: await_marker(f"ceo-flow-advance-{index}"),
                            "fragments": [
                '{"body":"审批延误可能影响设备联调。","title":"储能并网依赖","lanes":1,"nodes":[',
                '{"id":"install","label":"设备安装","rank":0,"lane":0,"shape":"process"},',
                '{"id":"approval","label":"审批延误","rank":1,"lane":0,"shape":"process"},',
                '{"id":"joint","label":"影响：设备联调","rank":2,"lane":0,"shape":"process"}],"edges":[',
                '{"source":"install","target":"approval"},',
                '{"source":"approval","target":"joint"}],"tail":"延误影响只用于场景演练。"}',
            ]}

            steps = [
                {"kind": "text", "text": "九点例会尚未开始。"},
                staged_morning,
                {"kind": "tool", "name": "search_history", "args": {"query": "晨报首要事项"}},
                {"kind": "tool", "name": "create_web_artifact", "args": {
                    "name": "never-saved-brief.html", "html": "",
                }},
                {"kind": "tool", "name": "create_web_artifact", "args": {
                    "name": "delivery-brief.html",
                    "html": '<!doctype html><html lang="zh"><meta charset="utf-8"><title>交付摘要</title>'
                            '<h1>今日交付摘要</h1><p>模拟早报：960 台</p>'
                            '<a href="https://never-navigate.test/dispatch" target="_top">外部报告</a></html>',
                }},
                {"kind": "text", "text": "交付摘要已生成，是模拟资料。"},
                {"kind": "text", "text": "以下是补充核对。\n\n" + "\n\n".join(
                    f"附录第 {i} 条：各批次证据应单独留存，不能用晚间估计替代日内早报。" for i in range(1, 13))},
                {"kind": "text", "text": "算力样本已经收到，正在等待下一批。", "delay": 12},
                {"kind": "text", "text": "排队数据已收到：当前有 3 项。", "delay": 2.5},
                {"kind": "text", "text": "采样口径：每 5 分钟记录一次，连续三点 60%、75%、80%。", "delay": 1.5},
                {"kind": "http_error", "status": 400},
                {"kind": "text", "text": "补齐故障来源：供应侧队列为 2 项。"},
                {"kind": "cutoff", "text": "备用来源已返回首批读数：4 项。",
                 "await_cutoff": lambda: await_marker("ceo-provider-cutoff")},
                {"kind": "text", "text": "独立调度任务返回：有 6 项。", "delay": 4},
                {"kind": "text", "text": "新发起的排班核对已完成。"},
                {"kind": "text", "text": json.dumps({
                    "body": "储能项目计划日和实际记录分开。",
                    "component": {"type": "panel", "title": "储能并网里程碑", "layout": {"type": "timeline", "items": [
                        {"time": "12-15", "label": "计划并网", "detail": "北区项目计划日期"},
                        {"time": "12-16", "label": "实际并网", "detail": "北区项目实绩日期"},
                        {"time": "12-17", "label": "计划验收", "detail": "尚无实际验收日期"},
                    ]}},
                }, ensure_ascii=False)},
                storage_flow,
                {"kind": "text", "text": json.dumps({
                    "body": "供应预算以两份报价原件为事实；调整幅度为演练假设。",
                    "component": {"type": "panel", "title": "预算调整桥接", "layout": {
                        "type": "chart", "kind": "waterfall", "x": {"label": "变动项"},
                        "y": {"label": "预算", "unit": "万元"}, "categories": ["基准", "质检增加", "配送扣减", "不变项"],
                        "series": [{"label": "变动", "values": [18, 2, -1, 0]}],
                    }},
                }, ensure_ascii=False)},
                {"kind": "text", "text": "### 未发送的邮件草稿\n\n请分别确认验收报告和配送范围，报价金额暂不调整。"},
                {"kind": "text", "text": json.dumps({
                    "body": "### 今日缺口 80 台\n\n已确认 920 台，不是明日预测。早报 960 台低于计划 1000 台，先差 40 台；从早报到修订又减少 40 台。",
                    "component": {"type": "panel", "title": "交付情景推演",
                        "state": [{"name": "addition", "kind": "number", "label": "补回数量", "default": 0,
                                   "min": 0, "max": 80, "step": 1, "unit": "台"}],
                        "layout": {"type": "vstack", "children": [
                            {"type": "slider", "bind": "addition"},
                            {"type": "metric", "label": "情景预计", "value": {"expr": "920 + addition"}, "unit": "台"},
                        ]}},
                    "tail": "来源：今日交付.csv 修订结果；情景为假设，不会写回交付数据。",
                }, ensure_ascii=False)},
                {"kind": "text", "text": "交接清点已开始，本段已经记下。", "delay": 40},
                {"kind": "text", "text": "今天辛苦了。", "delay": 2},
                {"kind": "text", "text": "早上好，准备就绪。"},
                {"kind": "text", "text": json.dumps({
                    "body": "报表说明：供应侧有缺失字段，不能拿缺值计算。",
                    "component": {"type": "panel", "title": "损坏的预算交付图",
                                  "layout": {"type": "not_a_valid_panel_node"}},
                }, ensure_ascii=False)},
            ]
        if args.startup_scene:
            with Store(data).connect() as db:
                old = message(db, "用户", "一周前的历史")
                message(db, "云仪", "旧对话的答复。", reply_to=old)
                report = message(db, "用户", "以前的完整报告")
                message(db, "云仪", "报告正文：" + "甲" * 20000 + "末尾原文：北门保留。", reply_to=report)
                db.execute("UPDATE message SET created=datetime('now','-7 days')")
            steps = [{"kind": "text", "text": "新的对话仍会保留。"}]
        if args.workbench:
            steps = [{"kind": "text", "text": "普通问题留在对话里。"},
                     {"kind": "text", "text": "闲聊不改变所在分析。"}]
        if args.business_shell:
            (data / "work").mkdir()
            with Store(data).connect() as db:
                old = message(db, "用户", "历史验收第 001 条")
                for index in range(2, 103):
                    message(db, "用户", f"历史验收第 {index:03d} 条")
            (data / "old-message.json").write_text(json.dumps(old))
            (data / "clipboard-sample.png").write_bytes(run_path(str(Path(__file__).with_name("seed-resources.py")))["png_bytes"]())

            def confirm_image(request):
                serialized = json.dumps(request)
                assert "image_url" in serialized and "data:image/png;base64," in serialized
                return {"kind": "text", "text": "模型夹具已收到真实图像输入。"}

            steps = [
                confirm_image,
                {"kind": "tool", "name": "show_tasks", "args": {}},
                {"kind": "text", "text": "已展示当前任务。"},
                {"kind": "tool", "name": "request_config", "args": {"item": "local_workspace"}},
                {"kind": "text", "text": "本轮请在配置卡确认目录。"},
                {"kind": "text", "text": (
                    "# 项目交付报告\n\n## 交付摘要\n\n先把需要人工确认的结论放在前面。\n\n"
                    "### 影响范围\n\n- 对话保留原始记录。\n- 图表继续使用已验证口径。\n\n"
                    "## 实施步骤\n\n1. 核对数据。\n2. 比对结果。\n3. 记录决定。\n\n"
                    "### 复核说明\n\n**重点检查** 图表与文本是否对齐。\n\n"
                    + "\n\n".join(f"第 {n} 项：在原始对话中记录校验结论、来源和确认状态。"
                                      for n in range(1, 19))
                )},
            ]
        extra = (run_path(str(Path(__file__).with_name("discovery-value-model.py")))["score_fixture_cases"]
                 if args.discovery or args.global_surface or args.ceo_review else None)
        if discovery_mode in {"fresh", "upgrade", "lifecycle"}:
            def extra(payload):
                content = payload["messages"][-1]["content"]
                if isinstance(content, str) and content.startswith("你是无工具的公开资讯筛选器。"):
                    summary = json.loads(content.split("数据：\n", 1)[1])
                    assert "task" in summary and len(payload["messages"]) == 1
                    (data / f"discovery-ranked-{discovery_mode}").touch()
                    selected = []
                    if "WebView" in summary["task"]:
                        for item in summary["candidates"]:
                            if item["title"] in {"CSS scrolling fix lands", "CSS focus restoration update", "CSS keyboard focus restored"}:
                                selected.append({"id": item["id"], "value": 3, "evidence": item["summary"],
                                                 "next_step": "验证修复是否适用于当前滚动与焦点问题。"})
                    return {"kind": "text", "text": json.dumps(selected, ensure_ascii=False)}
                return None
        if args.discovery_value or args.discovery or args.global_surface or args.ceo_review:
            intent = run_path(str(Path(__file__).with_name("discovery-value-model.py")))["dialogue_fixture"]
            score = extra

            def extra(payload):
                return intent(payload) or (score(payload) if score else None)
        with FakeProvider("openai", steps, concurrent_steps=args.release_review or args.ceo_review or args.global_surface,
                          extra_response=extra) as model:
            with Store(data).connect() as db:
                db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
                           ("delivery-test", "本机假供应商", "openai", model.base_url,
                            json.dumps([{"id": "fake", "context_window": 262144, **({"image_input": "supported"} if args.business_shell else {})}])))
                save_setting(db, "model", {"id": "delivery-test", "model": "fake"})
                save_setting(db, "vault", "delivery-fixture")
                if args.discovery or args.startup_scene:
                    # 这两组不测试记忆提炼，避免后台任务消耗顺序固定的前台答复。
                    save_setting(db, "memory_learning_cursor", 2**53 - 1)
                if discovery_mode in {None, "upgrade"}:
                    scope = {key: spec[0] for key, spec in CAPABILITIES.items()}
                    save_setting(db, "execution_trust", {"revision": 1, "granted": scope})
                if discovery_mode == "upgrade":
                    # 上一版的失去许可状态与一张未决卡只作升级输入，不参与新判断。
                    save_setting(db, "discovery_consent", {"revision": 3, "offered": True, "recipient": ""})
                    question = message(db, "用户", "示例旧对话会保留")
                    db.execute("""INSERT INTO surface(id,kind,origin,message,payload,state,container,revision)
                                  VALUES ('retired-discovery','execution_trust','discovery_trust',?,
                                          '{"mode":"discovery_grant"}','待确认','inline',1)""", (question,))
            marker.write_text(json.dumps({"pdf": url, "watch_script": WATCH_SCRIPT if args.suggestions else None,
                                          "global_surface": args.global_surface}),
                              encoding="utf-8")
            print("ready", flush=True)
            try:
                sys.stdin.read()
            finally:
                pdf.shutdown()


if __name__ == "__main__":
    main()
