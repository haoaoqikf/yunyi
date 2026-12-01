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
            assert view["streaming"] == data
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
        '数","components":[{"type":"steps","title":"操作","items":[{"label":"第一","detail":"观察"},',
        '{"label":"第二","detail":"计时"}]}]}',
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
    assert [len(f["components"][0]["items"]) if f["components"] else 0 for f in frames] == [0, 0, 1, 2]
    assert [f["seq"] for f in frames] == sorted({f["seq"] for f in frames})
    assert all(f["question"] == question for f in frames)
    final = service.handlers["timeline"]()
    assert "streaming" not in final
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
    assert user["status"] == "失败" and "streaming" not in failed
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


def test_core_restart_recovers_checkpoint_without_storing_every_fragment(live_chat, tmp_path, vault, monkeypatch):
    service, frames = live_chat
    tick = 1.0
    monkeypatch.setattr("yunyi_core.conversation.monotonic", lambda: tick)

    def interrupted(prompt, on_text):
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

    service.chat.runtime = StubRuntime(interrupted)
    with pytest.raises(KeyboardInterrupt):
        service.handlers["chat.send"](text="实验记录")
    question = frames[-1]["question"]
    service.close()
    restarted = Service(tmp_path, lambda *_: None, vault)
    try:
        final = restarted.timeline()
        user, = final["messages"]
        assert "streaming" not in final
        assert user["id"] == question and user["status"] == "失败"
        assert "重试" in user["detail"]["error"]
        assert user["detail"]["partial"] == {"body": "首" + "字" * 100 + "已保留", "components": []}
    finally:
        restarted.close()
