"""桌面验收用的本机假供应商：按用户问题内容返回工具调用或最终文字。

只实现 OpenAI Chat Completions 的非流式与流式响应，供独立数据目录中的
云仪核心走完整 SDK 路径。请求记录写入 JSONL，便于核对实际调用次数。
"""

import argparse
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FILES = {"笔记": "笔记.md", "继续": "继续.md", "撤权": "撤权.md", "取消": "取消.md"}
FINAL = {"笔记": "已写入。", "继续": "已继续写入。", "撤权": "已写入。", "取消": "已取消。"}


def _openai_tool(name, args):
    return {
        "id": "chatcmpl-1",
        "object": "chat.completion",
        "created": 0,
        "model": "fake",
        "choices": [
            {
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": None,
                    "tool_calls": [
                        {
                            "id": "call_1",
                            "type": "function",
                            "function": {
                                "name": name,
                                "arguments": json.dumps(args, ensure_ascii=False),
                            },
                        }
                    ],
                },
                "finish_reason": "tool_calls",
            }
        ],
        "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
    }


def _openai_text(text):
    return {
        "id": "chatcmpl-2",
        "object": "chat.completion",
        "created": 0,
        "model": "fake",
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": text},
                "finish_reason": "stop",
            }
        ],
        "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
    }


def _openai_stream(step):
    if step["kind"] == "tool":
        chunks = [
            {
                "id": "chatcmpl-s",
                "object": "chat.completion.chunk",
                "created": 0,
                "model": "fake",
                "choices": [
                    {
                        "index": 0,
                        "delta": {
                            "role": "assistant",
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "call_1",
                                    "type": "function",
                                    "function": {
                                        "name": step["name"],
                                        "arguments": json.dumps(
                                            step["args"], ensure_ascii=False
                                        ),
                                    },
                                }
                            ],
                        },
                        "finish_reason": None,
                    }
                ],
            },
            {
                "id": "chatcmpl-s",
                "object": "chat.completion.chunk",
                "created": 0,
                "model": "fake",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
            },
        ]
    else:
        chunks = [
            {
                "id": "chatcmpl-s",
                "object": "chat.completion.chunk",
                "created": 0,
                "model": "fake",
                "choices": [
                    {
                        "index": 0,
                        "delta": {"role": "assistant", "content": step["text"]},
                        "finish_reason": None,
                    }
                ],
            },
            {
                "id": "chatcmpl-s",
                "object": "chat.completion.chunk",
                "created": 0,
                "model": "fake",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            },
        ]
    body = "".join(
        f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n" for chunk in chunks
    )
    return body + "data: [DONE]\n\n"


def _text(value):
    if isinstance(value, str):
        return value
    parts = []
    for item in value or []:
        if isinstance(item, dict) and isinstance(item.get("text"), str):
            parts.append(item["text"])
    return "\n".join(parts)


def decide(body):
    """按最后一个用户问题与已有工具结果决定这一步的响应。"""
    messages = body.get("messages") or []
    last_user = ""
    for message in messages:
        if message.get("role") == "user":
            last_user = _text(message.get("content"))
    tools = sum(1 for message in messages if message.get("role") == "tool")
    # 提示里带有最近对话；取最后出现的关键词，避免被旧问题误导。
    name = max(
        (key for key in FILES if key in last_user),
        key=lambda key: last_user.rfind(key),
        default="",
    )
    if not name:
        return {"kind": "text", "text": "未识别的验收问题。"}
    path = FILES[name]
    if name == "取消":
        if tools == 0:
            return {"kind": "tool", "name": "read_file", "args": {"path": "说明.txt"}}
        if tools == 1:
            return {"kind": "tool", "name": "write_file", "args": {"path": path, "content": "结论"}}
        return {"kind": "text", "text": FINAL[name]}
    if tools == 0:
        return {"kind": "tool", "name": "write_file", "args": {"path": path, "content": "结论"}}
    return {"kind": "text", "text": FINAL[name]}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    log_path = None

    def log_message(self, *args):
        pass

    def _record(self, body):
        if self.log_path:
            with open(self.log_path, "a", encoding="utf-8") as file:
                file.write(
                    json.dumps(
                        {
                            "path": self.path,
                            "headers": {
                                key: value
                                for key, value in self.headers.items()
                                if key.lower()
                                in {"content-type", "authorization", "x-api-key"}
                            },
                            "tools": sorted(
                                tool.get("function", {}).get("name", "")
                                for tool in body.get("tools") or []
                            ),
                            "messages": len(body.get("messages") or []),
                        },
                        ensure_ascii=False,
                    )
                    + "\n"
                )

    def do_POST(self):
        length = int(self.headers.get("content-length") or 0)
        body = json.loads(self.rfile.read(length) or b"{}")
        self._record(body)
        step = decide(body)
        if body.get("stream"):
            data = _openai_stream(step).encode()
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        else:
            payload = (
                _openai_tool(step["name"], step["args"])
                if step["kind"] == "tool"
                else _openai_text(step["text"])
            )
            data = json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int)
    parser.add_argument("log", type=Path)
    args = parser.parse_args()
    Handler.log_path = str(args.log)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"listening http://127.0.0.1:{args.port}/v1", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
