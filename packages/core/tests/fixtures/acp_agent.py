"""通过真实 stdio 协议进行握手、进度、权限及取消测试。"""

import json
import os
import sys
import time
from pathlib import Path


def send(**value):
    print(json.dumps({"jsonrpc": "2.0", **value}), flush=True)


for line in sys.stdin:
    req = json.loads(line)
    method = req.get("method")
    if method == "initialize":
        assert req["params"]["protocolVersion"] == 1
        assert "OPENAI_API_KEY" not in os.environ
        if Path("pause-init").is_file():
            Path("handshake-started").touch()
            continue
        send(id=req["id"], result={"protocolVersion": 1, "agentCapabilities": {}})
    elif method == "session/new":
        assert Path(req["params"]["cwd"]).resolve() == Path.cwd()
        send(id=req["id"], result={
            "sessionId": "mock-session",
            "modes": {
                "currentModeId": "custom",
                "availableModes": [
                    {"id": "custom", "name": "Custom"},
                    {"id": "default", "name": "Default"},
                ],
            },
        })
    elif method == "session/set_mode":
        raise AssertionError("the client must preserve the configured mode")
    elif method == "session/prompt":
        prompt_id = req["id"]
        goal = req["params"]["prompt"][0]["text"]
        send(
            method="session/update",
            params={
                "sessionId": "mock-session",
                "update": {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": "已收到"},
                },
            },
        )
        send(
            method="session/update",
            params={
                "sessionId": "mock-session",
                "update": {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": "任务"},
                },
            },
        )
        if goal == "中断":
            # 让读取端先分派已写出的进度，再模拟适配器崩溃。
            time.sleep(0.2)
            sys.exit(2)
        if goal in {"等待取消", "忽略取消"}:
            continue
        if goal in {"max_tokens", "max_turn_requests", "refusal", "cancelled", "end_turn"}:
            send(id=prompt_id, result={"stopReason": goal})
            continue
        send(
            id=123,
            method="session/request_permission",
            params={
                "sessionId": "mock-session",
                "toolCall": {
                    "toolCallId": "test-write",
                    "title": "写入确认",
                    "locations": [] if goal == "无详细目标" else [{"path": "result.txt"}],
                },
                "options": [] if goal == "无审批选项" else [
                    {"optionId": "yes", "kind": "allow_once", "name": "允许"},
                    {"optionId": "no", "kind": "reject_once", "name": "拒绝"},
                    {"optionId": "custom-always", "kind": "allow_always", "name": "信任此目录"},
                ],
            },
        )
        if goal == "授权中断":
            time.sleep(0.3)
            sys.exit(2)
    elif method == "session/cancel":
        if goal != "忽略取消":
            send(id=prompt_id, result={"stopReason": "cancelled"})
    elif req.get("id") == 123:
        if req["result"]["outcome"].get("optionId") in {"yes", "custom-always"}:
            Path("result.txt").write_text("已授权", encoding="utf-8")
        send(id=prompt_id, result={"stopReason": "end_turn"})
