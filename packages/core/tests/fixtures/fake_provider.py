"""本地假供应商：让真实 SDK 走完整 HTTP 路径，便于端到端验证。

每次请求按脚本顺序取一步：
    {"kind": "tool", "name": "工具名", "args": {...}}
    {"kind": "text", "text": "最终回答"}
"""

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def openai_tool(name, args):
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


def openai_text(text):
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


def _anthropic_tool(name, args):
    return {
        "id": "msg_1",
        "type": "message",
        "role": "assistant",
        "model": "fake",
        "content": [{"type": "tool_use", "id": "toolu_1", "name": name, "input": args}],
        "stop_reason": "tool_use",
        "usage": {"input_tokens": 1, "output_tokens": 1},
    }


def _anthropic_text(text):
    return {
        "id": "msg_2",
        "type": "message",
        "role": "assistant",
        "model": "fake",
        "content": [{"type": "text", "text": text}],
        "stop_reason": "end_turn",
        "usage": {"input_tokens": 1, "output_tokens": 1},
    }


def _sse(events):
    return "".join(f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n" for name, data in events)


def openai_stream(step):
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
                                        "arguments": json.dumps(step["args"], ensure_ascii=False),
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
                "choices": [{"index": 0, "delta": {}, "finish_reason": step.get("finish_reason", "stop")}],
            },
        ]
    body = "".join(f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n" for chunk in chunks)
    return body + "data: [DONE]\n\n"


def _anthropic_stream(step):
    if step["kind"] == "tool":
        events = [
            (
                "message_start",
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_s",
                        "type": "message",
                        "role": "assistant",
                        "model": "fake",
                        "content": [],
                        "stop_reason": None,
                        "usage": {"input_tokens": 1, "output_tokens": 0},
                    },
                },
            ),
            (
                "content_block_start",
                {
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": {
                        "type": "tool_use",
                        "id": "toolu_1",
                        "name": step["name"],
                        "input": {},
                    },
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {
                        "type": "input_json_delta",
                        "partial_json": json.dumps(step["args"], ensure_ascii=False),
                    },
                },
            ),
            ("content_block_stop", {"type": "content_block_stop", "index": 0}),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "tool_use"},
                    "usage": {"output_tokens": 1},
                },
            ),
            ("message_stop", {"type": "message_stop"}),
        ]
    else:
        events = [
            (
                "message_start",
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_s",
                        "type": "message",
                        "role": "assistant",
                        "model": "fake",
                        "content": [],
                        "stop_reason": None,
                        "usage": {"input_tokens": 1, "output_tokens": 0},
                    },
                },
            ),
            (
                "content_block_start",
                {
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": {"type": "text", "text": ""},
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "text_delta", "text": step["text"]},
                },
            ),
            ("content_block_stop", {"type": "content_block_stop", "index": 0}),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "end_turn"},
                    "usage": {"output_tokens": 1},
                },
            ),
            ("message_stop", {"type": "message_stop"}),
        ]
    return _sse(events)


class _Server(ThreadingHTTPServer):
    """测试用服务器：核心在流式中断时断开连接是预期行为，不打印堆栈。"""

    daemon_threads = True

    def handle_error(self, request, client_address):
        pass


class FakeProvider:
    """在线程中运行的最小供应商实现，记录收到的请求头和请求体。

    `steps` 里每一项可以是字典，也可以是接收请求体的函数：后者用于按本次输入
    决定回答（例如压缩摘要必须引用真实的来源编号）。字典可以带 `delay`，把正文
    先送出再暂停，用来验证流式中断后的可读片段。
    """

    def __init__(self, api, steps, *, fail_status=None, concurrent_steps=False, extra_response=None):
        self.api = api
        self.steps = list(steps)
        self.fail_status = fail_status
        self.requests = []
        self.discovery_intent_requests = []
        self._lock = threading.Lock()
        owner = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def do_POST(self):
                length = int(self.headers.get("content-length") or 0)
                body = json.loads(self.rfile.read(length) or b"{}")
                if self.path.endswith("/count_tokens"):
                    # 计数请求不是生成请求：不消耗脚本步骤，只回一个保守的输入计数。
                    with owner._lock:
                        owner.requests.append(
                            {"path": self.path, "headers": dict(self.headers), "body": body}
                        )
                    self._send_json(
                        200,
                        {"input_tokens": max(1, len(json.dumps(body, ensure_ascii=False)) // 3)},
                    )
                    return
                content = next((m.get("content") for m in body.get("messages", []) if m.get("role") == "user"), None)
                # Anthropic 将同一条消息编码为内容块，后台判断不能消耗前台的响应步骤。
                if isinstance(content, list):
                    content = next((part.get("text") for part in content
                                    if isinstance(part, dict) and part.get("type") == "text"), None)
                intent = isinstance(content, str) and content.startswith("你判断这段近期对话")
                with owner._lock:
                    requests = owner.discovery_intent_requests if intent else owner.requests
                    requests.append({"path": self.path, "headers": dict(self.headers), "body": body})
                    if owner.fail_status:
                        self._send_json(owner.fail_status, {"error": {"message": "denied"}})
                        return
                    step = extra_response(body) if extra_response else None
                    if step is None and intent:
                        step = {"kind": "text", "text": '{"action":"skip","task":""}'}
                    if step is None:
                        step = owner.steps.pop(0) if owner.steps else {"kind": "text", "text": "完成"}
                    if callable(step) and not concurrent_steps:
                        step = step(body)
                if callable(step):
                    step = step(body)
                if step["kind"] == "http_error":
                    self._send_json(step["status"], {"error": {"message": "fixture request failed"}})
                elif self.path.endswith("/messages"):
                    self._send_anthropic(body, step)
                else:
                    self._send_openai(body, step)

            def _send_json(self, status, payload):
                data = json.dumps(payload, ensure_ascii=False).encode()
                self.send_response(status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _send_openai(self, body, step):
                if body.get("stream") and step["kind"] in ("gated_tool", "gated_text"):
                    self._send_gated(step)
                elif body.get("stream") and step["kind"] == "cutoff":
                    payload = openai_stream(step)
                    first = (payload.split("\n\n", 1)[0] + "\n\n").encode()
                    self.send_response(200)
                    self.send_header("content-type", "text/event-stream")
                    self.send_header("content-length", str(len(payload.encode())))
                    self.send_header("connection", "close")
                    self.end_headers()
                    self.close_connection = True
                    self.wfile.write(first)
                    self.wfile.flush()
                    # Stop without finish_reason or [DONE], and before the declared byte count.
                    step["await_cutoff"]()
                elif body.get("stream"):
                    payload = openai_stream(step)
                    self._send_stream(payload, step.get("delay"))
                else:
                    payload = openai_tool(step["name"], step["args"]) if step["kind"] == "tool" else openai_text(step["text"])
                    self._send_json(200, payload)

            def _send_gated(self, step):
                self.send_response(200)
                self.send_header("content-type", "text/event-stream")
                self.send_header("connection", "close")
                self.end_headers()
                self.close_connection = True

                def frame(delta, finish=None):
                    payload = {"id": "chatcmpl-gated", "object": "chat.completion.chunk", "created": 0,
                               "model": "fake", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
                    self.wfile.write(("data: " + json.dumps(payload, ensure_ascii=False) + "\n\n").encode())
                    self.wfile.flush()

                is_tool = step["kind"] == "gated_tool"
                for index, fragment in enumerate(step["fragments"]):
                    if index and not step["await_advance"](index):
                        return
                    if not is_tool:
                        frame({"role": "assistant", "content": fragment})
                        continue
                    call = {"index": 0, "function": {"arguments": fragment}}
                    if index == 0:
                        call.update(id="call_gated", type="function")
                        call["function"]["name"] = step["name"]
                    frame({"role": "assistant", "tool_calls": [call]})
                if not step["await_advance"](len(step["fragments"])):
                    return
                frame({}, "tool_calls" if is_tool else "stop")
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()

            def _send_anthropic(self, body, step):
                if body.get("stream"):
                    payload = _anthropic_stream(step)
                    self._send_stream(payload, step.get("delay"))
                else:
                    payload = _anthropic_tool(step["name"], step["args"]) if step["kind"] == "tool" else _anthropic_text(step["text"])
                    self._send_json(200, payload)

            def _send_stream(self, payload, delay):
                """正常一次性送出；带 delay 时先送正文帧再暂停，模拟流式中断。"""
                if not delay:
                    data = payload.encode()
                    self.send_response(200)
                    self.send_header("content-type", "text/event-stream")
                    self.send_header("content-length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                frames = [part + "\n\n" for part in payload.split("\n\n") if part.strip()]
                self.send_response(200)
                self.send_header("content-type", "text/event-stream")
                self.send_header("connection", "close")
                self.end_headers()
                self.close_connection = True
                stalled = False
                try:
                    for frame in frames:
                        self.wfile.write(frame.encode())
                        self.wfile.flush()
                        if not stalled and ('"content": "' in frame or "text_delta" in frame):
                            stalled = True
                            time.sleep(float(delay))
                except OSError:
                    # 核心在流式过程中被终止时连接已断开，忽略写入失败。
                    pass

        self._server = _Server(("127.0.0.1", 0), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def __enter__(self):
        self._thread.start()
        return self

    def __exit__(self, *exc):
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5)

    @property
    def base_url(self):
        host, port = self._server.server_address
        return f"http://{host}:{port}/v1"
