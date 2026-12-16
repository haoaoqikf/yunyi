"""真实供应商的浏览器验收入口：仅替换凭据取得方式，不替换模型和工具。"""

import argparse
import json
import logging
import re
import os
import sqlite3
from contextlib import closing
from pathlib import Path
import sys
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
        if record.name == "yunyi_core.discovery_value" and re.fullmatch(
            r"discovery (?:exploration|intent|rank): [A-Za-z0-9,:-]+", record.getMessage(),
        ):
            print("DISCOVERY_LIVE " + record.getMessage(), file=sys.stderr, flush=True)
        if record.name == "yunyi_core.panel_output":
            message = record.getMessage()
            if re.fullmatch(r"native_panel missing=(?:(?:panel|chart|diagram|slider|requested_kind),?){1,4} text=\d+", message):
                print("VISUAL_PANEL " + message, file=sys.stderr, flush=True)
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


def trace_model():
    original_translate = runtime.models.translate
    original_client = runtime.models.http_client

    def translate(error):
        mapped = original_translate(error)
        if mapped is not None:
            report_error(error)
        return mapped

    async def request_started(_request):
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
    if os.environ.get("YUNYI_VISUAL_CASE") == "discovery-live":
        logging.getLogger("yunyi_core.discovery_value").setLevel(logging.WARNING)
        trace_discovery_tools()

    class LiveVault:
        def __init__(self, _namespace):
            pass

        def get(self, provider):
            return key if provider == PROVIDER else None

    # 固定目标，不接受运行时输入覆盖，防止带凭据访问其它主机。
    service.Vault = LiveVault
    trace_model()
    if sys.platform != "win32":
        from pydantic_ai.capabilities import LocalWorkspace
        runtime.WindowsWorkspace = LocalWorkspace
    with Store(data).connect() as db:
        db.execute(
            "INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
            (PROVIDER, "OpenCode Go", "openai", "https://opencode.ai/inference/go/openai/v1",
             json.dumps([{"id": MODEL, "context_window": 262144}])),
        )
        save_setting(db, "model", {"id": PROVIDER, "model": MODEL})
        if os.environ.get("YUNYI_VISUAL_CASE") in (None, "", "workspace-read", "workspace-web", "supplier-facts-live"):
            # 仅对一次性测试数据库预置全局能力，覆盖用户实际遇到的已授权情形。
            save_setting(db, "execution_trust", {
                "revision": 1, "granted": {cap: spec[0] for cap, spec in CAPABILITIES.items()},
            })
    sys.argv = [sys.argv[0], "--data-dir", str(data)]
    main()
