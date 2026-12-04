"""P0 校验：依赖可导入、模型可构造、工具往返可用、请求头不外泄。

用法：
    .venv/Scripts/python experiments/providers/verify-agent-runtime.py

脚本只访问本机回环地址上的假供应商，不发出真实模型请求。
"""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages/core/src"))
sys.path.insert(0, str(ROOT / "packages/core/tests"))

from fixtures.fake_provider import FakeProvider  # noqa: E402
from pydantic_ai import Agent  # noqa: E402

from yunyi_core.agent import models  # noqa: E402

CALLS = []


def build_agent(model):
    agent = Agent(model, instructions="测试用助理。")

    @agent.tool_plain
    def list_items() -> str:
        """列出当前关注事项。"""
        CALLS.append("list_items")
        return "PR #42 等待评审"

    return agent


def check_headers(provider, key, api):
    assert provider.requests, "没有收到请求"
    for request in provider.requests:
        headers = {name.lower(): value for name, value in request["headers"].items()}
        assert "x-foreign" not in headers, headers
        assert "openai-organization" not in headers, headers
        assert "openai-project" not in headers, headers
        if api == "anthropic":
            assert headers.get("x-api-key") == key, headers
            assert "authorization" not in headers, headers
        else:
            assert headers.get("authorization") == f"Bearer {key}", headers
            assert "x-api-key" not in headers, headers


def run(api):
    key = f"{api}-only-key"
    steps = [
        {"kind": "tool", "name": "list_items", "args": {}},
        {"kind": "text", "text": "关注事项已读取。"},
    ]
    CALLS.clear()
    with FakeProvider(api, steps) as provider:
        model = models.build(api, provider.base_url, "fake", key, provider_id="probe")
        agent = build_agent(model)
        result = agent.run_sync("我有哪些事项？")
        assert result.output == "关注事项已读取。", result.output
        assert CALLS == ["list_items"], CALLS
        assert len(provider.requests) == 2, len(provider.requests)
        check_headers(provider, key, api)
    return "工具往返与请求头隔离通过"


def run_stream(api):
    key = f"{api}-stream-key"
    steps = [
        {"kind": "tool", "name": "list_items", "args": {}},
        {"kind": "text", "text": "流式完成。"},
    ]
    CALLS.clear()
    with FakeProvider(api, steps) as provider:
        model = models.build(api, provider.base_url, "fake", key, provider_id="probe")
        agent = build_agent(model)

        async def consume():
            from pydantic_ai.messages import (
                FunctionToolCallEvent,
                PartDeltaEvent,
                PartStartEvent,
                TextPart,
                TextPartDelta,
            )

            text, calls = [], []
            async with agent.run_stream_events("我有哪些事项？") as events:
                async for event in events:
                    if isinstance(event, PartStartEvent):
                        if isinstance(event.part, TextPart):
                            text.append(event.part.content)
                    elif isinstance(event, PartDeltaEvent):
                        delta = event.delta
                        if isinstance(delta, TextPartDelta) and delta.content_delta:
                            text.append(delta.content_delta)
                    elif isinstance(event, FunctionToolCallEvent):
                        calls.append(event.part.tool_name)
            return "".join(text), calls

        import asyncio

        text, calls = asyncio.run(consume())
        assert calls == ["list_items"], calls
        assert text == "流式完成。", text
        assert len(provider.requests) == 2, len(provider.requests)
        check_headers(provider, key, api)
    return "流式事件与请求头隔离通过"


def main():
    os.environ["OPENAI_ORG_ID"] = "must-not-leak"
    os.environ["OPENAI_PROJECT_ID"] = "must-not-leak"
    os.environ["ANTHROPIC_CUSTOM_HEADERS"] = "X-Foreign: unrelated-secret"
    os.environ["OPENAI_API_KEY"] = "env-openai-key"
    os.environ["ANTHROPIC_API_KEY"] = "env-anthropic-key"

    for api in ("openai", "anthropic"):
        print(f"[{api}] 非流式：{run(api)}")
        print(f"[{api}] 流式：{run_stream(api)}")

    for name in ("OPENAI_ORG_ID", "OPENAI_PROJECT_ID", "ANTHROPIC_CUSTOM_HEADERS", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"):
        assert name in os.environ, f"环境变量 {name} 未恢复"
    print("环境变量在构造客户端后已恢复")
    print("P0 通过")


if __name__ == "__main__":
    main()
