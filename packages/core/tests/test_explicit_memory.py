import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from yunyi_core.errors import UserError
from yunyi_core.service import Service

from support import StubRuntime


def test_chat_remembers_once_with_original_source_and_survives_restart(tmp_path, vault):
    rule = "每次阅读十分钟后写一行笔记。"
    original = "请帮我记住：" + rule
    first = Service(tmp_path, lambda *_: None, vault)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            requests = list(pool.map(lambda _: first.handlers["chat.send"](text=original), range(2)))
        tl = first.timeline()
        assert len(tl["memories"]) == 1
        memory = tl["memories"][0]
        assert memory["rule"] == rule and memory["enabled"] and memory["item"] is None
        assert memory["source"] == min(r["id"] for r in requests)
        assert [m["body"] for m in tl["messages"] if m["role"] == "用户"] == [original] * 2
        assert all(m["detail"]["memory"] for m in tl["messages"])
        for request in requests:
            assert any(m["reply_to"] == request["id"] and rule in m["body"] for m in tl["messages"])
    finally:
        first.close()

    restarted = Service(tmp_path, lambda *_: None, vault)
    calls = []

    def answer(prompt):
        calls.append(json.loads(prompt.split("\n", 1)[1]))
        return "已查阅。"

    try:
        restarted.chat.runtime = StubRuntime(lambda prompt, on_text: answer(prompt))
        restarted.handlers["chat.send"](text="我希望怎样记读书笔记？")
        assert rule in str(calls[-1]["基础记忆"])
        assert not calls[-1]["引用原文"]
        restarted.handlers["memory.save"](id=memory["id"], rule=rule, enabled=False)
        restarted.handlers["chat.send"](text="我的笔记习惯呢？")
        assert rule not in str(calls[-1])
        restarted.handlers["chat.send"](text="记住，" + rule)
        records = restarted.timeline()["memories"]
        assert len(records) == 1 and records[0]["id"] == memory["id"] and records[0]["enabled"]
    finally:
        restarted.close()


def test_same_preference_with_trailing_punctuation_keeps_one_row(tmp_path, vault):
    """只差句末标点的重复表达指向首次记录，并保留首次写法。"""
    app = Service(tmp_path, lambda *_: None, vault)
    try:
        first = app.handlers["chat.send"](text="请记住：我偏好简短的周报")
        again = app.handlers["chat.send"](text="请记住：我偏好简短的周报。")
        records = app.timeline()["memories"]
        assert len(records) == 1
        assert records[0]["rule"] == "我偏好简短的周报"
        assert records[0]["source"] == first["id"]
        reply = next(
            message
            for message in app.timeline()["messages"]
            if message.get("reply_to") == again["id"]
        )
        assert reply["body"] == "已保存过这条偏好：我偏好简短的周报"
    finally:
        app.close()


def test_requests_and_quotations_stay_in_conversation(tmp_path, vault):
    app = Service(tmp_path, lambda *_: None, vault)
    try:
        calls = []
        app.chat.runtime = StubRuntime(lambda p, on_text: calls.append(p) or "答复。")
        for query in (
            "你还记住我喜欢什么吗？", "不要记住我喜欢哪本书", "记住我的偏好了吗",
            "“请记住：午后看书”这句话怎么翻译？", "记住这个词是什么意思",
            "记住我喜欢什么颜色", "请记住：请不要保存这个偏好", "请记住是什么意思？",
        ):
            app.handlers["chat.send"](text=query)
        assert len(calls) == 8 and not app.timeline()["memories"]
        # 否定具体偏好本身仍是明确的保存请求，否定保存操作才不写入。
        app.handlers["chat.send"](text="记住不要在夜间通知我。")
        assert app.timeline()["memories"][0]["kind"] == "mute"
        with pytest.raises(UserError):
            app.handlers["chat.send"](text="请记住：" + "长" * 501)
        assert len(app.timeline()["memories"]) == 1
    finally:
        app.close()
