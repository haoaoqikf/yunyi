"""真实供应商的浏览器验收入口；命名的联网夹具场景才替换搜索和读取网络。"""

import argparse
import json
import logging
import re
import os
import sqlite3
from contextlib import closing
from functools import wraps
from pathlib import Path
import sys
from time import monotonic
from types import ModuleType
from uuid import uuid4

if sys.platform != "win32":
    class UnavailableWindowsAPI(ModuleType):
        def __getattr__(self, name):
            if name.startswith("__"):
                raise AttributeError(name)
            raise RuntimeError("可视化验收不执行 Windows 进程工具")

    for module in ("win32api", "win32con", "win32job"):
        sys.modules[module] = UnavailableWindowsAPI(module)

from yunyi_core import service
from yunyi_core.__main__ import main
from yunyi_core.agent import runtime
from yunyi_core.storage import Store, save_setting
from yunyi_core.execution_trust import CAPABILITIES

if os.environ.get("YUNYI_VISUAL_CASE") in {"automatic-visual-live", "spatial-canvas-live"} and os.environ.get("YUNYI_AUTO_BASELINE_SOURCE"):
    assert Path(runtime.__file__).resolve().is_relative_to(Path(os.environ["YUNYI_AUTO_BASELINE_SOURCE"]).resolve())
    print("AUTO_BENCH verified baseline core import", file=sys.stderr, flush=True)

MODEL = "deepseek-v4.1-flash"
PROVIDER = str(uuid4())


def report_error(error):
    kind = type(error).__name__
    if not re.fullmatch(r"[A-Za-z]+", kind):
        kind = "Unknown"
    status = getattr(error, "status_code", None)
    code = status if type(status) is int and 100 <= status <= 599 else "none"
    name = next((tool for tool in ("create_web_artifact", "create_text_artifact")
                 if tool in str(error)), "none")
    print(f"VISUAL_DIAG error={kind} http={code} tool={name}", file=sys.stderr, flush=True)


class SafeDiagnostics(logging.Handler):
    def emit(self, record):
        if record.name == "yunyi_core.agent.web_batch" and re.fullmatch(
            r"public web (?:foreground|discovery)-(?:search|read|pipeline) requested=\d+ usable=\d+ finished=\d+ "
            r"first_ms=(?:none|\d+) total_ms=\d+", record.getMessage(),
        ):
            print("WEB_BATCH_LIVE " + record.getMessage(), file=sys.stderr, flush=True)
        if record.name == "yunyi_core.discovery_value" and re.fullmatch(
            r"discovery (?:exploration|intent|rank): [A-Za-z0-9,:-]+", record.getMessage(),
        ):
            print("DISCOVERY_LIVE " + record.getMessage(), file=sys.stderr, flush=True)
        if record.name == "yunyi_core.panel_output":
            message = record.getMessage()
            if re.fullmatch(r"native_panel missing=(?:(?:panel|chart|diagram|slider|requested_kind|range|input|multi|date|button|metric),?){1,12} text=\d+", message):
                print("VISUAL_PANEL " + message, file=sys.stderr, flush=True)
        if record.name == "yunyi_core.agent.visual_delivery" and re.fullmatch(
            r"chart batch retry missing=\d+ invalid=\d+ accepted=\d+", record.getMessage(),
        ):
            print("VISUAL_SPEED " + record.getMessage(), file=sys.stderr, flush=True)
        if record.exc_info and record.exc_info[1] is not None:
            report_error(record.exc_info[1])


def report_state(data):
    with closing(sqlite3.connect((data / "yunyi.sqlite3").as_uri() + "?mode=ro", uri=True)) as db:
        run = db.execute("SELECT id,state FROM agent_run ORDER BY id DESC LIMIT 1").fetchone()
        states = {"执行中": "running", "完成": "done", "失败": "failed",
                  "待确认": "approval", "等待确认": "approval", "已停止": "stopped"}
        if run is None:
            print("VISUAL_STATE no_run")
            return
        calls, results = db.execute(
            "SELECT count(*) FILTER(WHERE kind='tool'), count(*) FILTER(WHERE kind='result') "
            "FROM agent_step WHERE run=? AND title='create_web_artifact'", (run[0],),
        ).fetchone()
        saved, inline = db.execute(
            "SELECT count(*), count(*) FILTER(WHERE v.inline_visual=1) FROM run_resource r "
            "JOIN resource_version v ON v.id=r.resource AND v.version=r.version WHERE r.run=?",
            (run[0],),
        ).fetchone()
        linked = db.execute(
            "SELECT count(*) FROM message_resource m JOIN run_resource r "
            "ON r.resource=m.resource AND r.version=m.version WHERE r.run=?", (run[0],),
        ).fetchone()[0]
        print(f"VISUAL_STATE run={states.get(run[1], 'other')} web_calls={calls} "
              f"web_results={results} saved={saved} inline={inline} linked={linked}")
        # 只记录落库组件的类别数量，不输出模型的任何正文或参数。
        panel_count = db.execute(
            "SELECT count(*) FROM message m, json_each(m.detail,'$.components') c "
            "WHERE m.reply_to=(SELECT question FROM agent_run WHERE id=?) "
            "AND json_extract(c.value,'$.type')='panel'", (run[0],),
        ).fetchone()[0]
        print(f"VISUAL_COMPONENTS panels={panel_count}")
        raw_usage = db.execute("SELECT usage FROM agent_run WHERE id=?", (run[0],)).fetchone()[0]
        if raw_usage:
            usage = json.loads(raw_usage)
            print("VISUAL_USAGE " + json.dumps({
                key: value for key in ("requests", "tool_calls", "input_tokens", "output_tokens")
                if type(value := usage.get(key)) is int
            }, separators=(",", ":")))


def trace_model():
    original_translate = runtime.models.translate
    original_client = runtime.models.http_client

    def translate(error):
        mapped = original_translate(error)
        if mapped is not None:
            report_error(error)
        return mapped

    async def request_started(request):
        if os.environ.get("YUNYI_LIVE_STYLED") == "1":
            body = json.loads(request.content)
            thinking = body.get("thinking") == {"type": "enabled"}
            print(f"VISUAL_SPEED tools={len(body.get('tools',[]))} bytes={len(request.content)} thinking={thinking}",
                  file=sys.stderr, flush=True)
        if os.environ.get("YUNYI_VISUAL_CASE") in ("multi-chart-budget", "multi-chart-plan-probe", "workspace-numeric-live"):
            body = json.loads(request.content)
            thinking = body.get("thinking") == {"type": "enabled"}
            explicit_cap = "max_tokens" in body or "max_completion_tokens" in body
            print(f"VISUAL_POLICY thinking={thinking} explicit_cap={explicit_cap} stream={bool(body.get('stream'))}",
                  file=sys.stderr, flush=True)
        print("VISUAL_HTTP request", file=sys.stderr, flush=True)

    async def response_headers(response):
        print(f"VISUAL_HTTP response={response.status_code}", file=sys.stderr, flush=True)

    def client(*args, **kwargs):
        result = original_client(*args, **kwargs)
        result.event_hooks["request"].append(request_started)
        result.event_hooks["response"].append(response_headers)
        return result

    runtime.models.translate = translate
    runtime.models.http_client = client



def install_compact_visual_probe():
    """隔离实验：只替换合成样例的规划步骤，仍走真实 DeepSeek、核心存储和界面渲染。"""
    from pydantic_ai import Agent, ModelRetry
    from pydantic_ai.capabilities import AbstractCapability
    from pydantic_ai.messages import ModelRequest, UserPromptPart
    from yunyi_core.components import normalized_component
    from yunyi_core.replies import wire_with_components

    facts = {
        "revenue": ("营收", [100, 124, 150], [88, 99, 115]),
        "profit": ("净利润", [12, 16, 21], [8, 11, 14]),
        "cash_flow": ("经营现金流", [15, 19, 26], [10, 13, 17]),
    }
    question = "把两家公司的各种财务信息铺满到整个界面上，主要以图表的形式。"
    original = runtime.Runtime._agent

    class ShortInput(AbstractCapability):
        async def before_model_request(self, ctx, request_context):
            request_context.messages = [
                ModelRequest(parts=[UserPromptPart(question)]),
                *request_context.messages[1:],
            ]
            return request_context

    def agent_for(self, model, ctx, workdir, run, **kwargs):
        if ctx is None or runtime.question_text(self.store, ctx.question) != question:
            return original(self, model, ctx, workdir, run, **kwargs)
        agent = Agent(model, output_type=str, retries=1, capabilities=[ShortInput()], instructions=(
            "选择用于比较两家公司的界面布局。已核验数据有三个指标：revenue 营收、profit 净利润、"
            "cash_flow 经营现金流，每个指标都是两家公司三年同期的同单位序列。"
            '只返回 JSON 格式 {"charts":[{"id":"revenue","kind":"line"}, ...]}。'
            "选择需要的指标并按重要性排序。kind 只允许 line 或 bar。不要重复指标，不要输出数字或正文。"
        ))

        @agent.output_validator
        def render_verified_plan(text):
            try:
                plan = json.loads(text.strip().removeprefix("```json").removesuffix("```").strip())
                choices = plan["charts"]
                if not isinstance(choices, list) or not 1 <= len(choices) <= 3:
                    raise ValueError
                seen = set()
                cards = []
                for entry in choices:
                    metric, kind = entry["id"], entry["kind"]
                    if metric in seen or kind not in ("line", "bar"):
                        raise ValueError
                    seen.add(metric)
                    label, first, second = facts[metric]
                    card = normalized_component({
                        "type": "panel", "title": label, "layout": {
                            "type": "chart", "kind": kind, "title": label,
                            "x": {"label": "年份"}, "y": {"label": label, "unit": "亿元"},
                            "categories": ["2023", "2024", "2025"],
                            "series": [{"label": "甲公司", "values": first}, {"label": "乙公司", "values": second}],
                        },
                    })
                    if card is None:
                        raise ValueError
                    cards.append({**card, "after": 0})
            except (IndexError, KeyError, TypeError, ValueError):
                raise ModelRetry("只返回含已核验指标 ID 和 line/bar 图形类型的合法 JSON。") from None
            return wire_with_components("两家公司同期数据对比", cards, [])

        return agent

    runtime.Runtime._agent = agent_for

def install_pipeline_fixture():
    """Only this named live model test uses deterministic public-page fixtures."""
    import asyncio
    from yunyi_core.agent import web

    values = {"blueoak": ("https://example.org/blueoak", 137),
              "silverbirch": ("https://example.com/silverbirch", 283),
              "whitepine": ("https://example.net/whitepine", 421)}
    denied = "https://example.edu/blueoak"

    async def search(query):
        word = next((name for name in values if name in query.casefold()), "")
        if not word:
            return []
        await asyncio.sleep({"blueoak":.10, "silverbirch":.20, "whitepine":.45}[word])
        url, _ = values[word]
        return [{"href": item, "title": word + " public quarterly report", "body": "report index"}
                for item in ([denied,url] if word == "blueoak" else [url])]

    async def fetch(url):
        if url == denied:
            raise web.PublicFetchFailed("fixture refusal", "denied")
        for name, (link, value) in values.items():
            if url == link:
                await asyncio.sleep(.32)
                return {"url":link, "title":name+" public quarterly report",
                        "content":f"Isolated fixture official-style quarterly report: {name} had {value} confirmed orders in Q2."}
        raise web.PublicFetchFailed("fixture missing", "unsupported-content")

    web.search_web = search
    web.web_fetch = fetch


def trace_foreground_web():
    # The real browser uses the unchanged real tools. Log only stage and
    # latency, never queries, URLs, model payloads, or returned text.
    from yunyi_core.agent import web

    def wrap(name):
        operation = getattr(web, name)

        @wraps(operation)
        async def traced(*args, **kwargs):
            start = monotonic()
            status = "unavailable"
            print(f"WEB_LIVE {name} start", file=sys.stderr, flush=True)
            try:
                result = await operation(*args, **kwargs)
                usable = bool(result) if isinstance(result, list) else (
                    isinstance(result, dict) and bool(str(result.get("content") or "").strip())
                )
                status = "usable" if usable else "empty"
                return result
            finally:
                print(f"WEB_LIVE {name} {status} ms={round((monotonic()-start)*1000)}",
                      file=sys.stderr, flush=True)

        setattr(web, name, traced)

    for name in ("search_web", "web_fetch"):
        wrap(name)


def trace_discovery_tools():
    from yunyi_core import discovery_explore

    def wrap(name):
        operation = getattr(discovery_explore, name)

        async def traced(*args):
            print(f"DISCOVERY_LIVE tool={name} stage=start", file=sys.stderr, flush=True)
            try:
                result = await operation(*args)
            except Exception as exc:
                # Class only; exception messages may include arbitrary client data.
                kind = type(exc).__name__
                if re.fullmatch(r"[A-Za-z]+", kind):
                    print(f"DISCOVERY_LIVE tool={name} stage={kind}", file=sys.stderr, flush=True)
                raise
            print(f"DISCOVERY_LIVE tool={name} stage=returned", file=sys.stderr, flush=True)
            return result

        setattr(discovery_explore, name, traced)

    for tool in ("search_web", "web_fetch", "fetch_world_bank"):
        wrap(tool)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--report", action="store_true")
    parser.add_argument("--report-discovery", action="store_true")
    parser.add_argument("--verify-read", type=Path)
    parser.add_argument("--require-file", action="append", default=[])
    parser.add_argument("--verify-web")
    parser.add_argument("--no-workspace", action="store_true")
    parser.add_argument("--report-workspace-online", action="store_true")
    args = parser.parse_args()
    data = args.data_dir.resolve()
    if not data.parent.name.startswith("yunyi-visual-live-"):
        raise SystemExit("必须使用独立验收数据目录")
    if args.verify_web:
        with closing(sqlite3.connect((data / "yunyi.sqlite3").as_uri() + "?mode=ro", uri=True)) as db:
            run = db.execute("SELECT id,workdir FROM agent_run ORDER BY id DESC LIMIT 1").fetchone()
            fetched = run and db.execute(
                """SELECT 1 FROM agent_step s JOIN agent_step r ON r.run=s.run AND r.call_id=s.call_id
                   WHERE s.run=? AND s.kind='tool' AND r.kind='result' AND r.state='完成'
                   AND s.title='web_fetch' AND instr(s.detail,?)>0""", (run[0], args.verify_web),
            ).fetchone()
            if not fetched or (args.no_workspace and run[1]):
                raise SystemExit("未成功读取指定网页，或者普通网页读取绑定了本地目录")
        raise SystemExit(0)
    if args.verify_read is not None:
        expected = args.verify_read.resolve()
        if not expected.is_relative_to(data.parent / "projects"):
            raise SystemExit("只验证测试项目")
        with closing(sqlite3.connect((data / "yunyi.sqlite3").as_uri() + "?mode=ro", uri=True)) as db:
            latest = db.execute("SELECT id,workdir FROM agent_run ORDER BY id DESC LIMIT 1").fetchone()
            if not latest or not latest[1] or Path(latest[1]).resolve() != expected:
                raise SystemExit("本轮未使用指定测试项目")
            for name in args.require_file or ["README.md"]:
                read = db.execute(
                    "SELECT 1 FROM agent_step s JOIN agent_step r ON r.run=s.run AND r.call_id=s.call_id "
                    "WHERE s.run=? AND s.kind='tool' AND r.kind='result' AND r.state='完成' "
                    "AND s.title='read_file' AND instr(lower(s.detail),lower(?))>0",
                    (latest[0], name),
                ).fetchone()
                if not read:
                    raise SystemExit("未通过 read_file 读取全部指定原件")
        raise SystemExit(0)
    if args.report_workspace_online:
        with closing(sqlite3.connect((data / "yunyi.sqlite3").as_uri() + "?mode=ro", uri=True)) as db:
            rows = list(db.execute("""SELECT title,kind,state,detail FROM agent_step
                                    WHERE run=(SELECT max(id) FROM agent_run)
                                    AND title IN ('web_fetch','fetch_world_bank','search_web','deliver_visual','plan_visual_workspace') ORDER BY id"""))
            target = "api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD"
            found = any(title == "web_fetch" and kind == "tool" and target in detail
                        for title,kind,state,detail in rows)
            verified = any(title == "web_fetch" and kind == "result" and state == "完成"
                           and "18316765021690" in detail for title,kind,state,detail in rows)
            run = db.execute("SELECT usage FROM agent_run ORDER BY id DESC LIMIT 1").fetchone()
            usage = json.loads(run[0]) if run and run[0] else {}
            components = list(db.execute(
                "SELECT json_extract(c.value,'$.layout.kind'),json_type(c.value,'$.period_binding') "
                "FROM message m,json_each(m.detail,'$.components') c "
                "WHERE m.reply_to=(SELECT question FROM agent_run ORDER BY id DESC LIMIT 1)"
            ))
            print(json.dumps({"ok": found and verified, "stored_visuals": components, "state": ";".join(f"{t}:{k}:{s}" for t,k,s,_ in rows),
                              "model_requests": usage.get("requests"),
                              "fetches": sum(k == "tool" and t in ("web_fetch", "fetch_world_bank") for t,k,_,_ in rows),
                              "chart_deliveries": sum(k == "tool" and t == "deliver_visual" for t,k,_,_ in rows)}))
        raise SystemExit(0)
    if args.report_discovery:
        with closing(sqlite3.connect((data / "yunyi.sqlite3").as_uri() + "?mode=ro", uri=True)) as db:
            row = db.execute("SELECT value FROM settings WHERE name='discovery_exploration'").fetchone()
            last = next(reversed(json.loads(row[0]).values()), {}) if row else {}
            state = {"status": last.get("status", "pending"),
                     "reason": last.get("reason") or last.get("retry", {}).get("reason")}
            # 只与本次隔离浏览器在内存中对照；不向终端输出核验正文。
            state["verified"] = [{"url": x["url"], "evidence": x["evidence"],
                                  "evidence_kind": x.get("evidence_kind")} for x in last.get("rows", [])]
            print(json.dumps(state, ensure_ascii=False))
        raise SystemExit(0)
    if args.report:
        report_state(data)
        raise SystemExit(0)
    key = os.environ.pop("OPENCODE_GO_API_KEY", "")
    if not key:
        raise SystemExit("缺少真实模型密钥，不能进行验收")

    logging.getLogger().handlers[:] = [SafeDiagnostics()]
    logging.getLogger().setLevel(logging.ERROR)
    logging.getLogger("yunyi_core.panel_output").setLevel(logging.WARNING)
    if os.environ.get("YUNYI_LIVE_STYLED") == "1":
        logging.getLogger("yunyi_core.agent.visual_delivery").setLevel(logging.INFO)
    if os.environ.get("YUNYI_VISUAL_CASE") in ("discovery-live", "discovery-indicator-live"):
        logging.getLogger("yunyi_core.discovery_value").setLevel(logging.WARNING)
        trace_discovery_tools()

    if os.environ.get("YUNYI_VISUAL_CASE", "").startswith("web-batch-") or os.environ.get("YUNYI_VISUAL_CASE") in ("discovery-live", "discovery-indicator-live"):
        logging.getLogger("yunyi_core.agent.web_batch").setLevel(logging.DEBUG)

    if os.environ.get("YUNYI_VISUAL_CASE") == "web-batch-pipeline-fixture-live":
        install_pipeline_fixture()
    if os.environ.get("YUNYI_VISUAL_CASE", "").startswith("web-batch-"):
        trace_foreground_web()

    class LiveVault:
        def __init__(self, _namespace):
            pass

        def get(self, provider):
            return key if provider == PROVIDER else None

    # 固定目标，不接受运行时输入覆盖，防止带凭据访问其它主机。
    service.Vault = LiveVault
    trace_model()
    if os.environ.get("YUNYI_VISUAL_CASE") == "multi-chart-plan-probe":
        install_compact_visual_probe()
    if sys.platform != "win32":
        from pydantic_ai.capabilities import LocalWorkspace
        runtime.WindowsWorkspace = LocalWorkspace
    configured_window = os.environ.get("YUNYI_LIVE_CONTEXT_WINDOW")
    if configured_window not in (None, "8192", "32768"):
        raise SystemExit("真实模型验收的临时窗口只支持 8192 或 32768")
    window = int(configured_window) if configured_window else (
        1000000 if os.environ.get("YUNYI_VISUAL_CASE") in (
            "multi-chart-budget", "multi-chart-plan-probe", "workspace-numeric-live"
        ) else 262144
    )
    with Store(data).connect() as db:
        db.execute(
            "INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
            (PROVIDER, "OpenCode Go", "openai", "https://opencode.ai/inference/go/openai/v1",
             json.dumps([{"id": MODEL, "context_window": window}])),
        )
        save_setting(db, "model", {"id": PROVIDER, "model": MODEL})
        if os.environ.get("YUNYI_VISUAL_CASE") == "discovery-handoff-live":
            from yunyi_core.discovery import INBOX
            from yunyi_core.storage import message
            first = message(db, "用户", "这是隔离的发现交互验收。")
            message(db, "云仪", "原研究现场仍可继续阅读。", reply_to=first)
            items = [
                {"id": "change:" + "a" * 24, "kind": "change", "title": "合成发现甲",
                 "reason": "验证深入研究交接", "evidence": "仅供测试的虚构资料。",
                 "source": {"label": "合成来源", "url": "https://example.org/fixture-a"},
                 "draft": "这是虚构的离线交接测试，不打开来源、不联网、不调用工具。请用一句话说明为什么图表应与解释相邻，句末写「交接验证成功」。来源标识：https://example.org/fixture-a"},
                {"id": "change:" + "b" * 24, "kind": "change", "title": "合成发现乙",
                 "reason": "验证另一条仍保留", "source": {"label": "合成来源", "url": "https://example.org/fixture-b"},
                 "draft": "仅供测试：研究合成资料乙。来源：https://example.org/fixture-b"},
            ]
            save_setting(db, INBOX, {"items": items, "batch": [item["id"] for item in items]})

        if os.environ.get("YUNYI_VISUAL_CASE") == "workspace-numeric-live":
            from yunyi_core.storage import message

            source = message(db, "用户", "以下为两家虚构公司的已给定数据，单位亿元。"
                             "2023/2024/2025 年，甲公司营收 100/124/150，净利润 12/16/21，"
                             "经营现金流 15/19/26；乙公司营收 88/99/115，净利润 8/11/14，经营现金流 10/13/17。")
            message(db, "云仪", "已收到这两家公司的数据。", reply_to=source)
        if os.environ.get("YUNYI_VISUAL_CASE") == "workspace-reuse-live":
            from yunyi_core.components import normalized_component
            from yunyi_core.storage import message

            source = message(db, "用户", "对比两家公司 2023 到 2025 年财务信息。")
            cards = []
            for title, left, right in (
                ("营收", [100, 124, 150], [88, 99, 115]),
                ("净利润", [12, 16, 21], [8, 11, 14]),
                ("经营现金流", [15, 19, 26], [10, 13, 17]),
            ):
                cards.append(normalized_component({
                    "type": "panel", "title": title, "layout": {
                        "type": "chart", "kind": "bar", "title": title, "x": {"label": "年份"},
                        "y": {"label": title, "unit": "亿元"}, "categories": ["2023", "2024", "2025"],
                        "series": [{"label": "甲公司", "values": left}, {"label": "乙公司", "values": right}],
                    },
                }))
            assert all(cards)
            message(db, "云仪", "三项数据均已核对。", reply_to=source, detail={"components": cards})
        if os.environ.get("YUNYI_VISUAL_CASE") in (None, "", "workspace-read", "workspace-web", "supplier-facts-live", "media-nodes-live"):
            # 仅对一次性测试数据库预置全局能力，覆盖用户实际遇到的已授权情形。
            save_setting(db, "execution_trust", {
                "revision": 1, "granted": {cap: spec[0] for cap, spec in CAPABILITIES.items()},
            })
    if os.environ.get("YUNYI_VISUAL_CASE") in ("unified-answer-live", "automatic-visual-live", "media-nodes-live", "html-escape-live", "native-controls-live", "unified-content-live", "terminal-layout-live", "layout-balance-live", "discovery-handoff-live"):
        # This scenario asks a real model about synthetic local inputs only.
        # Keep the background RSS/search jobs out of this focused acceptance run.
        import importlib

        entry = importlib.import_module("yunyi_core.__main__")

        class LocalInputService(service.Service):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, discovery_feeds=(), **kwargs)
                self.discovery.tick = lambda: None
                self.discovery.ranking.tick = lambda: None

        entry.Service = LocalInputService

    sys.argv = [sys.argv[0], "--data-dir", str(data)]
    main()
