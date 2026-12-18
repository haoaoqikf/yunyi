import asyncio

import pytest

from yunyi_core.errors import UserError
from yunyi_core.service import Service

from support import StubRuntime


@pytest.fixture
def live_chat(tmp_path, vault):
    frames = []

    def emit(name, data):
        if name == "chat.stream":
            # 窗口重连读取与刚刚收到的事件相同的进度，且可同时定位已提交的问题。
            view = service.handlers["timeline"]()
            assert view["streams"] == [data]
            assert view["messages"][-1]["id"] == data["question"]
            assert view["messages"][-1]["status"] == "发送中"
            frames.append(data)

    service = Service(tmp_path, emit, vault)
    try:
        yield service, frames
    finally:
        if not service.stop.is_set():
            service.close()


def test_timeline_streams_body_and_growing_cards_before_single_final_reply(live_chat, monkeypatch):
    service, frames = live_chat
    tick = 1.0
    monkeypatch.setattr("yunyi_core.conversation.monotonic", lambda: tick)
    chunks = [
        '{"body":"读',
        '数","components":[{"type":"panel","title":"操作","layout":{"type":"disclosure","items":[{"label":"第一","detail":"观察"},',
        '{"label":"第二","detail":"计时"}]}}]}',
    ]

    def generate(prompt, on_text):
        nonlocal tick
        for chunk in chunks:
            tick += 0.1
            on_text(chunk)
        return "".join(chunks)

    service.chat.runtime = StubRuntime(generate)
    question = service.handlers["chat.send"](text="如何记录实验读数？")["id"]
    assert [f["body"] for f in frames] == ["", "读", "读数", "读数"]
    assert [len(f["components"][0]["layout"]["items"]) if f["components"] else 0 for f in frames] == [0, 0, 1, 2]
    assert [f["seq"] for f in frames] == sorted({f["seq"] for f in frames})
    assert all(f["question"] == question for f in frames)
    final = service.handlers["timeline"]()
    assert final.get("streams", []) == []
    user, reply = final["messages"]
    assert user["status"] == "完成" and user["detail"] == {}
    assert reply["reply_to"] == question and reply["body"] == "读数"
    assert reply["detail"]["components"] == frames[-1]["components"]


def test_interrupted_stream_keeps_partial_and_retry_replaces_it_on_same_question(live_chat):
    service, frames = live_chat

    def disconnect(prompt, on_text):
        on_text("尚在生成")
        on_text("的正文")
        raise UserError("模型连接中断")

    service.chat.runtime = StubRuntime(disconnect)
    question = service.handlers["chat.send"](text="回顾上节课")["id"]
    failed = service.timeline()
    user, = failed["messages"]
    assert user["status"] == "失败" and failed.get("streams", []) == []
    assert user["detail"] == {"error": "模型连接中断", "partial": {"body": "尚在生成的正文", "components": []}}
    assert service.handlers["chat.retry"](id=question) == {"id": question}
    last_seq = frames[-1]["seq"]

    def retry(prompt, on_text):
        assert frames[-1]["seq"] > last_seq and frames[-1]["body"] == ""
        assert service.timeline()["messages"][-1]["detail"] == {}
        on_text("重试成功")
        return "重试成功"

    service.chat.runtime = StubRuntime(retry)
    result = service.handlers["chat.retry"](id=question)
    user, answer = service.timeline()["messages"]
    assert result == {"id": question, "reply_id": answer["id"]}
    assert user["status"] == "完成" and user["detail"] == {}
    assert answer["reply_to"] == question and answer["body"] == "重试成功"
    with pytest.raises(UserError, match="仅可重试"):
        service.handlers["chat.retry"](id=question)


def test_bar_components_reach_the_wire_and_the_saved_reply(live_chat):
    """模型交出柱状图后，流帧与最终回复都带得上，且每个帧都通过共享协议校验。"""
    from yunyi_core.protocol import envelope, validator

    service, frames = live_chat
    from yunyi_core.replies import _SIMPLE, parse_reply
    import json

    wire = json.dumps({"component": _SIMPLE}, ensure_ascii=False)
    chunks = ["成本对比\n", wire[:-12], wire[-12:], "\n口径：元"]
    expected = parse_reply("".join(chunks))[1]

    def generate(prompt, on_text):
        for chunk in chunks:
            on_text(chunk)
        return "".join(chunks)

    service.chat.runtime = StubRuntime(generate)
    service.handlers["chat.send"](text="比较各方案成本")
    # 桌面丢掉任何未通过协议校验的帧，所以这里按真实事件封套逐帧校验。
    assert all(
        validator.is_valid(envelope("event", name="chat.stream", data=frame))
        for frame in frames
    )
    # 分类与数值成对：任何一帧都不出现半张柱状图。
    for frame in frames:
        for part in frame["components"]:
            assert len(part["layout"]["categories"]) == len(part["layout"]["series"][0]["values"])
    assert any(frame["components"] for frame in frames)
    final = service.handlers["timeline"]()
    assert final["messages"][-1]["body"] == "成本对比\n\n口径：元"
    assert final["messages"][-1]["detail"]["components"] == expected


def test_core_restart_recovers_checkpoint_without_storing_every_fragment(live_chat, tmp_path, vault, monkeypatch):
    service, frames = live_chat
    tick = 1.0
    monkeypatch.setattr("yunyi_core.conversation.monotonic", lambda: tick)

    def interrupted(prompt, on_text):
        # The actual provider invokes the stream callback on an event loop.
        # A synchronous fixture bypasses the timer and cannot test coalescing.
        async def stream_then_interrupt():
            nonlocal tick
            on_text("首")
            for _ in range(100):
                tick += 0.001
                on_text("字")
            assert len(frames) < 8
            assert service.timeline()["messages"][-1]["detail"]["partial"]["body"] == "首"
            tick += 2
            on_text("已保留")
            raise KeyboardInterrupt

        asyncio.run(stream_then_interrupt())

    service.chat.runtime = StubRuntime(interrupted)
    with pytest.raises(KeyboardInterrupt):
        service.handlers["chat.send"](text="实验记录")
    question = frames[-1]["question"]
    service.close()
    restarted = Service(tmp_path, lambda *_: None, vault)
    try:
        final = restarted.timeline()
        user, = final["messages"]
        assert final.get("streams", []) == []
        assert user["id"] == question and user["status"] == "失败"
        assert "重试" in user["detail"]["error"]
        assert user["detail"]["partial"] == {"body": "首" + "字" * 100 + "已保留", "components": []}
    finally:
        restarted.close()


@pytest.mark.parametrize(("stopping", "pending"), [(True, False), (False, False), (False, True)])
def test_chat_stop_between_model_response_and_commit(tmp_path, vault, monkeypatch, stopping, pending):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    from fixtures.fake_provider import FakeProvider

    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    final_text = "实验结论已准备好。"
    step = ({"kind": "tool", "name": "read_file", "args": {"path": "note.txt"}}
            if pending else {"kind": "text", "text": final_text})
    received, settle = Event(), Event()
    with FakeProvider("openai", [step]) as provider:
        app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
        app.discovery.changed = lambda: None
        try:
            app.handlers["provider.save"](
                config={"name": "回环", "api": "openai", "base_url": provider.base_url,
                        "models": [{"id": "fake"}]},
                key="fixture-key", active_model="fake",
            )
            if pending:
                work = tmp_path / "work"
                work.mkdir()
                (work / "note.txt").write_text("合成资料", encoding="utf-8")
                app.handlers["workspace.configure"](path=str(work))
            runtime_answer = app.runtime.answer

            def hold_before_settlement(*args, **kwargs):
                outcome = runtime_answer(*args, **kwargs)
                received.set()
                assert settle.wait(8)
                return outcome

            monkeypatch.setattr(app.runtime, "answer", hold_before_settlement)
            with ThreadPoolExecutor(max_workers=1) as pool:
                sent = pool.submit(app.handlers["chat.send"],
                                   text="读取 note.txt" if pending else "总结这个实验。")
                try:
                    assert received.wait(8)
                    question = app.handlers["timeline"]()["messages"][0]["id"]
                    if stopping:
                        assert app.handlers["chat.stop"](question=question) == {"requested": True}
                finally:
                    settle.set()
                assert sent.result(timeout=8)["id"] == question

            result = app.handlers["timeline"]()
            user = next(row for row in result["messages"] if row["id"] == question)
            replies = [row for row in result["messages"] if row["reply_to"] == question]
            if stopping:
                assert user["status"] == "已取消"
                assert not replies
                assert user["detail"]["partial"]["body"] == final_text
            elif pending:
                assert user["status"] == "等待授权" and not replies
                assert any(s["kind"] == "execution_trust" and s["actions"] for s in result["surfaces"])
            else:
                assert user["status"] == "完成"
                assert [row["body"] for row in replies] == [final_text]
            assert len(provider.requests) == 1
        finally:
            app.close()


def test_empty_failed_retry_restores_previous_unfinished_reply(live_chat, tmp_path, vault):
    import json
    import sqlite3

    service, frames = live_chat

    def interrupted(prompt, on_text):
        on_text(json.dumps({"body": "原来已经取得的结果", "components": [
            {"type": "panel", "title": "原来已取回的资料", "layout": {
                "type": "disclosure", "items": [{"label": "来源", "detail": "本地夹具"}],
            }},
        ]}, ensure_ascii=False))
        raise UserError("首次连接中断")

    service.chat.runtime = StubRuntime(interrupted)
    question = service.handlers["chat.send"](text="分析本轮进展")["id"]
    first, = service.handlers["timeline"]()["messages"]
    previous = first["detail"]["partial"]
    assert previous["components"][0]["title"] == "原来已取回的资料"
    restarted_dir = tmp_path / "restart-snapshot"
    restarted_dir.mkdir()

    def offline(prompt, on_text):
        assert frames[-1]["body"] == ""
        assert service.handlers["timeline"]()["messages"][0]["detail"] == {}
        with service.store.connect() as db, sqlite3.connect(restarted_dir / "yunyi.sqlite3") as snapshot:
            db.backup(snapshot)
        raise UserError("重试未能连接")

    service.chat.runtime = StubRuntime(offline)
    assert service.handlers["chat.retry"](id=question) == {"id": question}
    failed, = service.handlers["timeline"]()["messages"]
    assert failed["id"] == question and failed["status"] == "失败"
    assert failed["detail"]["partial"] == previous
    assert "重试未能连接" in failed["detail"]["error"]
    assert "保留上次未完成" in failed["detail"]["error"]
    restarted = Service(restarted_dir, lambda *_: None, vault, defer_polling=True)
    try:
        recovered, = restarted.handlers["timeline"]()["messages"]
        assert recovered["id"] == question and recovered["status"] == "失败"
        assert recovered["detail"]["partial"] == previous
        assert recovered["detail"]["error"] == "上次请求已中断，可重试。"
    finally:
        restarted.close()

    def next_partial(prompt, on_text):
        on_text("新的独立进展")
        raise UserError("再次中断")

    service.chat.runtime = StubRuntime(next_partial)
    service.handlers["chat.retry"](id=question)
    newer, = service.handlers["timeline"]()["messages"]
    assert newer["detail"]["partial"] == {"body": "新的独立进展", "components": []}
    assert newer["detail"]["error"] == "再次中断"

    service.chat.runtime = StubRuntime(lambda prompt, on_text: "最终回答")
    result = service.handlers["chat.retry"](id=question)
    user, answer = service.handlers["timeline"]()["messages"]
    assert user["detail"] == {} and answer["id"] == result["reply_id"]
    assert answer["body"] == "最终回答" and answer["reply_to"] == question
