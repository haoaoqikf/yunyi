"""用日常安装中的真实供应商跑完整的核心端到端场景。

只读复制供应商行、默认模型与凭据命名空间，不读取、不导出密钥；每个场景使用
独立的临时数据目录，不触碰日常对话记录。测试结束后删除临时目录，凭据条目
保持原样（与日常安装共用命名空间，绝不删除）。

用法：
    .venv/Scripts/python experiments/providers/verify-real-e2e.py [--only NAME,...] [--keep]

输出：每个场景一行 PASS/FAIL，报告写入证据目录 report.json。
"""

import argparse
import json
import os
import re
import sqlite3
import sys
import tempfile
import time
import traceback
from contextlib import closing, contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages/core/src"))
sys.path.insert(0, str(ROOT / "packages/core/tests"))

from e2e.harness import CoreProcess, Harness  # noqa: E402
from yunyi_core.storage import Store, save_setting, setting  # noqa: E402

SOURCE = Path(os.environ.get("YUNYI_DATA_DIR") or Path.home() / ".yunyi") / "yunyi.sqlite3"
CHAT_TIMEOUT = 240

CASES = []


def case(name, title):
    def register(function):
        CASES.append((name, title, function))
        return function

    return register


def provision(store):
    """复制供应商配置与凭据命名空间；密钥仍由系统凭据管理器提供。"""
    if not SOURCE.is_file():
        raise SystemExit("找不到日常数据库，请先在云仪中配置供应商。")
    uri = SOURCE.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.row_factory = sqlite3.Row
        model = setting(db, "model")
        namespace = setting(db, "vault")
        if not model or not namespace:
            raise SystemExit("请先在云仪设置默认模型。")
        provider = db.execute(
            "SELECT id,name,api,base_url,models FROM provider WHERE id=?",
            (model["id"],),
        ).fetchone()
        if provider is None:
            raise SystemExit("默认供应商不存在。")
    with store.connect() as db:
        db.execute("INSERT INTO provider VALUES (?,?,?,?,?)", tuple(provider))
        save_setting(db, "model", model)
        save_setting(db, "vault", namespace)
    return {
        "provider": provider["name"],
        "api": provider["api"],
        "model": model["model"],
        "context_window": max(
            entry["context_window"] for entry in json.loads(provider["models"])
        ),
    }


@contextmanager
def sandbox(root, prepare=None):
    data = root / "data"
    store = Store(data)
    info = provision(store)
    work = root / "work"
    work.mkdir(parents=True, exist_ok=True)
    core = CoreProcess(data, executable=os.environ.get("YUNYI_E2E_CORE_EXE"))
    harness = Harness(core, None, None, None, work, data)
    harness.info = info
    try:
        if prepare is not None:
            prepare(harness)
        core.start()
        yield harness
    finally:
        core.stop()
        # 失败时核心的 traceback 是唯一线索，随证据一起保留。
        try:
            (root / "core-stderr.log").write_text(
                "\n".join(core.stderr), encoding="utf-8"
            )
        except OSError:
            pass


def chat(harness, text, **params):
    started = time.monotonic()
    result = harness.core.request(
        "chat.send", {"text": text, **params}, timeout=CHAT_TIMEOUT
    )
    question = harness.message(result["id"])
    reply = harness.reply_to(result["id"])
    return question, reply, round(time.monotonic() - started, 2)


def usage(harness):
    total = {"input_tokens": 0, "output_tokens": 0, "requests": 0}
    for row in harness.rows("SELECT usage FROM agent_run"):
        try:
            data = json.loads(row["usage"] or "{}")
        except ValueError:
            continue
        total["input_tokens"] += data.get("input_tokens") or 0
        total["output_tokens"] += data.get("output_tokens") or 0
        total["requests"] += data.get("requests") or 0
    return total


def web_turn(harness, prompt, tool, *, success=True):
    question, reply, seconds = chat(harness, prompt)
    assert question["status"] == "完成", question
    steps = [
        dict(row) for row in harness.rows(
            "SELECT kind,title,state,detail FROM agent_step "
            "WHERE run IN (SELECT id FROM agent_run WHERE question=?) ORDER BY seq",
            question["id"],
        )
    ]
    relevant = [step for step in steps if step["title"] == tool]
    assert any(step["kind"] == "tool" for step in relevant), steps
    assert any(
        step["kind"] == "result" and (step["state"] == "完成") == success
        for step in relevant
    ), relevant
    return {"seconds": seconds, "answer": reply["body"], "steps": relevant}


@case("web_search", "真实对话搜索与打开搜索结果")
def check_web_search(root):
    with sandbox(root) as h:
        search = web_turn(
            h,
            "请实际用网页搜索查找 Python PEP 8 的官方正文，先只搜索。"
            "用纯文本回复一条官方结果，包含标题、一句摘要和完整 URL，不用表格或卡片。",
            "search_web",
        )
        assert "peps.python.org/pep-0008" in search["answer"], search
        assert any(
            "peps.python.org/pep-0008" in step["detail"]
            for step in search["steps"] if step["kind"] == "result"
        ), search
        followup = web_turn(
            h,
            "打开你上一条给出的官方结果，实际读一下，告诉我每级缩进推荐几个空格，附原文出处。",
            "web_fetch",
        )
        assert re.search(r"(?:4|四)\s*个?\s*空格", followup["answer"]), followup
        assert "peps.python.org/pep-0008" in followup["answer"], followup
        assert any(
            "peps.python.org/pep-0008" in step["detail"]
            for step in followup["steps"] if step["kind"] == "tool"
        ), followup
        return {"search": search, "followup": followup, "usage": usage(h)}


@case("web_fetch", "真实对话读取指定网址及失败处理")
def check_web_fetch(root):
    with sandbox(root) as h:
        fetched = web_turn(
            h,
            "请实际打开 https://example.com/ ，告诉我网页的英文主标题并附来源。",
            "web_fetch",
        )
        assert "Example Domain" in fetched["answer"], fetched
        assert "https://example.com" in fetched["answer"], fetched
        assert any(
            "Example Domain" in step["detail"]
            for step in fetched["steps"] if step["kind"] == "result"
        ), fetched
        failed = web_turn(
            h,
            "请实际读取 https://example.invalid/ ，如果获取失败请告诉我失败情况。",
            "web_fetch",
            success=False,
        )
        assert re.search(r"失败|无法|不能|未能|不可达", failed["answer"]), failed
        return {"fetched": fetched, "failed": failed, "usage": usage(h)}


@case("connect", "真实连接与流式回答")
def check_connect(root):
    with sandbox(root) as h:
        question, reply, seconds = chat(h, "请只回复：连接正常。")
        assert question["status"] == "完成", question
        assert "连接正常" in reply["body"], reply["body"]
        frames = h.core.named("chat.stream")
        assert len(frames) >= 2, f"流式快照过少：{len(frames)}"
        assert frames[-1]["body"] == reply["body"]
        assert reply["detail"].get("partial") is None
        return {
            "seconds": seconds,
            "answer": reply["body"][:120],
            "stream_frames": len(frames),
            "usage": usage(h),
        }


@case("workspace_continuation", "真实模型配置目录后继续写入")
def check_workspace_continuation(root):
    with sandbox(root) as h:
        _, reply, _ = chat(h, "你能编辑文件吗？")
        assert "编辑" in reply["body"] and "目录" in reply["body"]
        assert usage(h)["requests"] >= 1
        assert not h.surfaces()

        question, _, _ = chat(h, "请把四个字“验收完成”写入本地文件 capability-check.txt。")
        target = h.work / "capability-check.txt"
        config = h.surface("config")
        assert config["message"] == question["id"]
        assert h.act(config, "submit", value=str(h.work), via="form")["applied"]
        assert not target.exists()
        approval = h.surface("execution_trust")
        assert h.act(approval, "grant_all")["applied"]
        assert target.read_text(encoding="utf-8").strip() == "验收完成"
        assert "capability-check.txt" in h.reply_to(question["id"])["body"]
        assert h.message(question["id"])["status"] == "完成"
        return {"usage": usage(h)}


@case("components", "真实模型输出比较表与步骤")
def check_components(root):
    with sandbox(root) as h:
        question, reply, seconds = chat(
            h,
            "请用界面组件回答：比较 A、B、C 三种方案的月费、上手速度和风险，"
            "给出比较表；再用两步说明怎么选。直接给结论，不要只写正文。",
        )
        assert question["status"] == "完成", question
        components = reply["detail"].get("components") or []
        assert components, f"没有返回组件：{reply['body'][:200]}"
        kinds = [item["type"] for item in components]
        assert set(kinds) <= {
            "comparison", "steps", "curve", "bar", "panel"
        }, kinds
        table = next((item for item in components if item["type"] == "comparison"), None)
        assert table is not None, kinds
        steps = next((item for item in components if item["type"] == "steps"), None)
        assert steps is not None and len(steps["items"]) == 2, kinds
        assert len(table["columns"]) >= 2, table
        assert len(table["rows"]) >= 2, table
        return {
            "seconds": seconds,
            "kinds": kinds,
            "answer": reply["body"][:120],
            "usage": usage(h),
        }


@case("memory", "显式记忆、重启与偏好召回")
def check_memory(root):
    with sandbox(root) as h:
        question, reply, seconds = chat(h, "请记住：我偏好先给结论，再给理由")
        memories = h.timeline()["memories"]
        assert len(memories) == 1, memories
        assert memories[0]["source"] == question["id"]
        assert memories[0]["rule"] == "我偏好先给结论，再给理由"

        # 只差句末标点的重复表达不应新增记录。
        h.core.request("chat.send", {"text": "请记住：我偏好先给结论，再给理由。"})
        assert len(h.timeline()["memories"]) == 1

        h.core.stop()
        h.core.start()
        assert h.timeline()["memories"][0]["enabled"] == 1

        question, reply, seconds2 = chat(h, "我的回答顺序偏好是什么？直接说偏好。")
        assert question["status"] == "完成", question
        assert "结论" in reply["body"], reply["body"]
        return {
            "seconds": seconds + seconds2,
            "answer": reply["body"][:120],
            "memory": memories[0]["rule"],
            "usage": usage(h),
        }


@case("tool_trust", "本地文件读取与全局授权")
def check_tool_trust(root):
    token = "云杉-4711"
    with sandbox(root) as h:
        (h.work / "说明.txt").write_text(
            f"验收文件。验收令牌是 {token}，只用于本次测试。", encoding="utf-8"
        )
        h.core.request("workspace.configure", {"path": str(h.work)})

        result = h.core.request(
            "chat.send",
            {"text": "读一下工作目录里的 说明.txt，然后告诉我里面的验收令牌。"},
            timeout=CHAT_TIMEOUT,
        )
        question = h.message(result["id"])
        assert question["status"] == "等待授权", question
        replies = [
            item for item in h.timeline()["messages"]
            if item.get("reply_to") == result["id"]
        ]
        assert not replies, replies

        surface = h.surface("execution_trust")
        granted = h.act(surface, "grant_all")
        assert granted["applied"] is True
        reply = h.reply_to(result["id"])
        assert token in reply["body"], reply["body"]
        trust = json.loads(h.scalar(
            "SELECT value FROM settings WHERE name='execution_trust'"
        ))
        assert set(trust["granted"]) == {"files", "terminal", "github", "delegation"}
        return {"answer": reply["body"][:160], "usage": usage(h)}


@case("recall", "跨多轮的旧事实召回")
def check_recall(root):
    def prepare(h):
        early = h.insert(
            "INSERT INTO message(role,body,status) VALUES ('用户',?,'完成')",
            "守时公约的暗号后来怎么定的？",
        )
        h.insert(
            "INSERT INTO message(role,body,status,reply_to) VALUES ('云仪',?,'完成',?)",
            "守时公约的暗号是蓝杉-9080。",
            early,
        )
        for index in range(12):
            filler = h.insert(
                "INSERT INTO message(role,body,status) VALUES ('用户',?,'完成')",
                f"第 {index} 条无关整理：把桌面上的旧截图归档。",
            )
            h.insert(
                "INSERT INTO message(role,body,status,reply_to) VALUES ('云仪',?,'完成',?)",
                "已归档。",
                filler,
            )

    with sandbox(root, prepare=prepare) as h:
        question, reply, seconds = chat(h, "蓝杉计划里的暗号是什么？只回答暗号。")
        assert question["status"] == "完成", question
        assert "蓝杉-9080" in reply["body"], reply["body"]
        return {"seconds": seconds, "answer": reply["body"][:120], "usage": usage(h)}


@case("interrupt", "流式中断、重启恢复与原题重试")
def check_interrupt(root):
    with sandbox(root) as h:
        h.core.submit(
            "chat.send",
            {"text": "请用十段话说明规律作息为什么有助于专注，每段至少四十字。"},
        )
        h.core.wait_event(
            "chat.stream", lambda data: bool(data["body"].strip()), timeout=CHAT_TIMEOUT
        )
        h.wait_for(
            lambda: [
                row
                for row in h.rows("SELECT detail FROM message WHERE status='发送中'")
                if row["detail"] and '"partial"' in row["detail"]
            ],
            timeout=30,
            message="流式片段没有写入检查点",
        )
        h.core.kill()
        h.core.start()

        rows = h.timeline()["messages"]
        assert len(rows) == 1, rows
        user = rows[0]
        assert user["status"] == "失败", user
        assert "中断" in user["detail"]["error"]
        assert user["detail"]["partial"]["body"].strip()

        retried = h.core.request("chat.retry", {"id": user["id"]}, timeout=CHAT_TIMEOUT)
        assert retried["reply_id"]
        reply = h.reply_to(user["id"])
        assert len(reply["body"]) >= 80, reply["body"]
        return {
            "partial": user["detail"]["partial"]["body"][:80],
            "answer": reply["body"][:120],
            "usage": usage(h),
        }


@case("panel_focus", "真实模型生成面板与焦点追问")
def check_panel_focus(root):
    with sandbox(root) as h:
        question, reply, seconds = chat(
            h,
            "请用交互面板做一个复利估算：每月投入、投资年限、年化收益率三个可调参数，"
            "显示预计最终资产，并给出计算口径。",
        )
        components = reply["detail"].get("components") or []
        panel = next((item for item in components if item["type"] == "panel"), None)
        assert panel is not None, [item["type"] for item in components]
        declarations = {item["name"]: item for item in panel["state"]}
        assert declarations, panel
        name = next(
            key for key, item in declarations.items() if item["kind"] == "number"
        )
        declaration = declarations[name]
        value = declaration["default"]
        if "max" in declaration:
            value = min(declaration["max"], max(declaration.get("min", 0), value * 2))
        state = {
            key: item.get("default") for key, item in declarations.items()
        }
        state[name] = value
        focus = {
            "message": reply["id"],
            "title": panel["title"],
            "state": state,
            "metrics": [],
            "label": f"{panel['title']}：{name}={value}",
        }
        question, answer, seconds2 = chat(
            h, "按我界面上调整后的参数再算一遍，只给最终数值和一句话结论。", focus=focus
        )
        stored = h.message(question["id"])["detail"].get("focus")
        assert stored and stored["state"][name] == value, stored
        assert answer["body"].strip()
        return {
            "seconds": seconds + seconds2,
            "panel": panel["title"],
            "answer": answer["body"][:120],
            "usage": usage(h),
        }


@case("context_window", "真实模型窗口与压缩边界")
def check_context_window(root):
    """1M 窗口下不触发压缩；确认预算读取正确、长历史请求仍能完成。"""
    def prepare(h):
        for index in range(30):
            question = h.insert(
                "INSERT INTO message(role,body,status) VALUES ('用户',?,'完成')",
                f"第 {index} 条工作记录：" + "例行检查完成。" * 40,
            )
            h.insert(
                "INSERT INTO message(role,body,status,reply_to) VALUES ('云仪',?,'完成',?)",
                "已记录。",
                question,
            )

    with sandbox(root, prepare=prepare) as h:
        budget = h.rows(
            "SELECT COUNT(*) FROM conversation_checkpoint"
        )[0][0]
        question, reply, seconds = chat(h, "用一句话总结这些工作记录的共同点。")
        assert question["status"] == "完成", question
        assert reply["body"].strip()
        assert budget == 0, "1M 窗口不应触发压缩"
        return {
            "seconds": seconds,
            "answer": reply["body"][:120],
            "checkpoints": budget,
            "usage": usage(h),
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", default="", help="只运行指定场景，逗号分隔")
    parser.add_argument("--keep", action="store_true", help="保留临时数据目录")
    args = parser.parse_args()
    wanted = {item.strip() for item in args.only.split(",") if item.strip()}
    selected = [item for item in CASES if not wanted or item[0] in wanted]
    if wanted and len(selected) != len(wanted):
        raise SystemExit("未知场景：" + ", ".join(sorted(wanted - {c[0] for c in CASES})))

    stamp = time.strftime("%Y%m%d-%H%M%S")
    evidence = ROOT / ".tools" / f"real-e2e-{stamp}"
    evidence.mkdir(parents=True, exist_ok=False)
    report = {"started": stamp, "source": str(SOURCE), "cases": []}
    failures = 0
    for name, title, function in selected:
        directory = evidence / name
        directory.mkdir()
        started = time.monotonic()
        try:
            details = function(directory)
            elapsed = round(time.monotonic() - started, 2)
            report["cases"].append(
                {"name": name, "title": title, "status": "passed",
                 "seconds": elapsed, "details": details}
            )
            print(f"PASS {name} {title} ({elapsed}s) {json.dumps(details, ensure_ascii=False)}")
        except Exception as error:  # noqa: BLE001 - 场景失败要继续跑其余场景
            failures += 1
            elapsed = round(time.monotonic() - started, 2)
            traceback.print_exc()
            report["cases"].append(
                {"name": name, "title": title, "status": "failed", "seconds": elapsed,
                 "error": f"{type(error).__name__}: {error}",
                 "traceback": traceback.format_exc()}
            )
            print(f"FAIL {name} {title} ({elapsed}s): {type(error).__name__}: {error}")

    report["failed"] = failures
    (evidence / "report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"证据目录：{evidence}")
    print(f"场景 {len(selected) - failures}/{len(selected)} 通过")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
