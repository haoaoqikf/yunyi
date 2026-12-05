"""Live, read-only comparison. No private documents and no credentials in the report."""
import argparse
import asyncio
import json
import os
import re
import time
import unicodedata
from contextlib import asynccontextmanager
from pathlib import Path

from pydantic_ai import Agent
from pydantic_ai.capabilities import AbstractCapability, on_event
from pydantic_ai.messages import ToolReturnPart
from pydantic_ai.models.function import DeltaToolCall, FunctionModel
from pydantic_ai.models.wrapper import WrapperModel
from yunyi_core.agent.models import build
from pydantic_ai_harness.sub_agents import (
    DelegationFinishedEvent, DelegationStartedEvent, SubAgent, SubAgents,
)

MODEL = "deepseek-v4.1-flash"
ENDPOINT = "https://opencode.ai/inference/go/openai/v1"
FIXTURES = Path(__file__).with_name("report-agent-cases.json")
SUMMARY = """认真复核事实。只输出 JSON Lines：每个重要差异一行完整 JSON。
每行必须有 key, old, new, refs。key 使用给定字段名；old/new 保留数值和单位，不加空格；
日期用 YYYY-MM-DD；复合值用 + 连接；refs 是恰好两个证据编号（先 A 后 B，不带方括号）。
不要输出标题、代码围栏、标记或其他文字。不要用猜测补不存在的信息。"""
CHILD = """你是只读材料核对员。仅从下方分配给你的报告核对主任务中的关键项。
输出紧凑的逐项证据：保留实际值、单位、限定条件以及方括号中的原文编号，不要自行比较另一份。
"""
B_INSTRUCTION = """必须先使用 delegate_task 工具，在同一个模型回合对 A_doc 和 B_doc 各委托一次。
两位核对员各自已经有对应报告，无需索要文档。将用户给的所有查询字段和任务目标转给二者，
等两份结果后，依据下方格式汇总。第一回合只调用工具，不输出正文。\n"""
SETTINGS = {"max_tokens": 1200, "temperature": 0, "extra_body": {"thinking": {"type": "disabled"}}}


class Delegations(AbstractCapability):
    def __init__(self, started):
        self.started = started
        self.events = []

    @on_event(DelegationStartedEvent)
    async def opening(self, ctx, event):
        self.events.append({"name": event.agent_name, "kind": "start",
                            "t": round(time.perf_counter() - self.started, 3)})

    @on_event(DelegationFinishedEvent)
    async def closing(self, ctx, event):
        self.events.append({"name": event.agent_name, "kind": "finish", "outcome": event.outcome,
                            "t": round(time.perf_counter() - self.started, 3)})


class FixedFanOut(WrapperModel):
    """Use the real Harness tool twice, without relying on the model to choose delegation."""
    def __init__(self, wrapped, goal):
        super().__init__(wrapped)
        async def fanout(_messages, _info):
            yield {index: DeltaToolCall(
                name="delegate_task", tool_call_id=f"evidence_{side}",
                json_args=json.dumps({"agent_name": f"{side}_doc", "task": goal}, ensure_ascii=False),
            ) for index, side in enumerate(("A", "B"))}
        self.dispatch_model = FunctionModel(stream_function=fanout)

    @asynccontextmanager
    async def request_stream(self, messages, model_settings, model_request_parameters, run_context=None):
        had_delegation = any(isinstance(part, ToolReturnPart) and part.tool_name == "delegate_task"
                             for message in messages for part in message.parts)
        model = self.wrapped if had_delegation else self.dispatch_model
        async with model.request_stream(messages, model_settings, model_request_parameters, run_context) as stream:
            yield stream


def normalized(value):
    value = unicodedata.normalize("NFKC", str(value)).casefold()
    value = re.sub(r"\s+", "", value)
    value = re.sub(r"^(?:仅|只含|只包含|只|必须)", "", value)
    value = re.sub(r"(?:共同|同时)?(?:批准|审批)$", "", value)
    return re.sub(r"和|及|与|、", "+", value)


def decode(line):
    try:
        value = json.loads(line.strip())
        if isinstance(value, dict) and {"key", "old", "new", "refs"} <= value.keys() and isinstance(value["key"], str):
            return value
    except (ValueError, TypeError):
        pass
    return None


def scored(finding, expected):
    old, new, left, right = expected
    exact = normalized(finding["old"]) == normalized(old) and normalized(finding["new"]) == normalized(new)
    refs = finding["refs"]
    if isinstance(refs, str):
        refs = re.findall(r"[AB]\d+", refs.upper())
    exact_refs = refs == [left, right]
    return exact, exact_refs


async def trial(model, case, route, root, number, model_decides=False):
    start = time.perf_counter()
    row = {"case": case["name"], "route": route, "trial": number}
    recorder = Delegations(start)
    try:
        files = [(root / f"{number}-{side}.txt") for side in ("A", "B")]
        docs = await asyncio.gather(*(asyncio.to_thread(path.read_text, encoding="utf-8") for path in files))
        goal = f"任务：{case['goal']}\n输出字段名依次为：{', '.join(case['expected'])}。"
        capabilities = []
        if route == "B":
            child_agents = [Agent(model, name=f"{side}_doc", description=f"核对报告 {side}",
                                  instructions=CHILD + "\n" + doc, model_settings=SETTINGS,
                                  retries=0) for side, doc in zip(("A", "B"), docs)]
            capabilities = [
                SubAgents(agents=[SubAgent(child, read_only=True, max_calls=1, timeout_seconds=35)
                                  for child in child_agents], max_depth=2, inherit_tools=False),
                recorder,
            ]
        parent_model = FixedFanOut(model, goal) if route == "B" and not model_decides else model
        parent = Agent(parent_model, name=f"report_summary_{route}", model_settings=SETTINGS, retries=0,
                       instructions=(B_INSTRUCTION if route == "B" and model_decides else "") + SUMMARY,
                       capabilities=capabilities)
        prompt = goal if route == "B" else goal + "\n\n报告 A：\n" + docs[0] + "\n\n报告 B：\n" + docs[1]
        first = None
        entire = ""
        buffer = ""
        async with asyncio.timeout(80):
            async with parent.run_stream(prompt, infer_name=False) as stream:
                async for chunk in stream.stream_text(delta=True, debounce_by=None):
                    entire += chunk
                    buffer += chunk
                    parts = buffer.split("\n")
                    buffer = parts.pop()
                    for line in parts:
                        item = decode(line)
                        if first is None and item and item["key"] in case["expected"] and all(scored(item, case["expected"][item["key"]])):
                            first = time.perf_counter() - start
                tail = decode(buffer)
                if first is None and tail and tail["key"] in case["expected"] and all(scored(tail, case["expected"][tail["key"]])):
                    first = time.perf_counter() - start
        actual = {}
        unknown = 0
        duplicates = 0
        for line in entire.splitlines():
            item = decode(line)
            if item and item["key"] in case["expected"]:
                duplicates += int(item["key"] in actual)
                actual[item["key"]] = item
            elif line.strip():
                unknown += 1
        row["fields"] = {}
        for k, expected in case["expected"].items():
            record = actual.get(k)
            value, refs = scored(record, expected) if record else (False, False)
            row["fields"][k] = {"values_correct": value, "refs_correct": refs,
                                "present": bool(record)}
        row["bad_lines"] = unknown
        row["duplicates"] = duplicates
        row["first_verified_sec"] = round(first, 3) if first is not None else None
        row["findings"] = list(actual.values())
    except Exception as exc:
        row["error"] = type(exc).__name__
        status = getattr(exc, "status_code", None)
        if isinstance(status, int):
            row["http_status"] = status
    row["seconds"] = round(time.perf_counter() - start, 3)
    row["delegations"] = recorder.events
    if route == "B":
        ended = [(e["name"], e.get("outcome")) for e in recorder.events if e["kind"] == "finish"]
        row["both_delegated"] = sorted(ended) == [("A_doc", "ok"), ("B_doc", "ok")]
        points = {(e["name"], e["kind"]): e["t"] for e in recorder.events}
        row["children_overlap"] = row["both_delegated"] and max(points["A_doc", "start"], points["B_doc", "start"]) < min(points["A_doc", "finish"], points["B_doc", "finish"])
    return row


async def run(options):
    import tempfile
    key = os.environ.pop("OPENCODE_GO_API_KEY", None)
    if not key:
        raise SystemExit("需要通过已授权的真实模型测试入口启动。")
    # Match the desktop acceptance runner's proxy policy without logging proxy configuration.
    for name in tuple(os.environ):
        if name.casefold() in {"all_proxy", "no_proxy"}:
            os.environ.pop(name, None)
    os.environ["NO_PROXY"] = "127.0.0.1,localhost"
    cases = json.loads(FIXTURES.read_text(encoding="utf-8"))
    if options.case:
        cases = [row for row in cases if row["name"] in options.case]
    with tempfile.TemporaryDirectory(prefix="yunyi-report-bench-") as directory:
        directory = Path(directory)
        for idx, case in enumerate(cases):
            for side, contents in case["docs"].items():
                (directory / f"{idx}-{side}.txt").write_text(contents, encoding="utf-8")
        model = build("openai", ENDPOINT, MODEL, key, "yunyi-report-ab", visual=True)
        async def paired(index, case):
            for route in (("A", "B") if index % 2 == 0 else ("B", "A")):
                result = await trial(model, case, route, directory, index, options.model_decides)
                print(json.dumps(result, ensure_ascii=False), flush=True)
        try:
            if options.serial:
                for i, case in enumerate(cases):
                    await paired(i, case)
            else:
                await asyncio.gather(*(paired(i, case) for i, case in enumerate(cases)))
        finally:
            await model.client.close()



if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--case", action="append")
    parser.add_argument("--serial", action="store_true")
    parser.add_argument("--model-decides", action="store_true", help="Exploratory run without forced delegation.")
    asyncio.run(run(parser.parse_args()))
