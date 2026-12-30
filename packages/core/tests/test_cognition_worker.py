import json
from concurrent.futures import ThreadPoolExecutor
from threading import Event

from yunyi_core.context_budget import ContextBudget
from yunyi_core.service import Service
from yunyi_core.storage import message

from support import StubRuntime


def provider(service, window):
    id = service.providers.save(
        {
            "name": "假供应商",
            "api": "openai",
            "base_url": "http://127.0.0.1:1/v1",
            "models": [{"id": "fake", "context_window": window}],
        },
        key="fixture-key",
    )["id"]
    service.providers.select(id, "fake")


def test_background_pass_merges_pending_range_into_one_checkpoint(tmp_path, vault):
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    try:
        provider(app, 65536)
        # 十二条消息跨过半窗口压缩阈值，并且一批能够容纳。
        body = "已完成的记录。" * 150
        with app.store.connect() as db:
            for turn in range(6):
                question = message(db, "用户", f"第 {turn} 轮。" + body)
                message(db, "云仪", "回答。" + body, reply_to=question)
            latest = db.execute("SELECT MAX(id) FROM message").fetchone()[0]

        calls = []

        def answer(prompt, provider_id, model, *, usage):
            calls.append(prompt)
            payload = json.loads(prompt.split("\n", 1)[1])
            usage.update(input_tokens=10, output_tokens=5)
            return json.dumps({"summary": "已合并的进度", "sources": [payload["messages"][-1]["id"]]})

        app.providers.answer = answer
        app.providers.context_budget = lambda db: ContextBudget(65536)
        app._cognition_pass()

        assert len(calls) == 1
        with app.store.connect() as db:
            rows = db.execute(
                "SELECT first_message,last_message FROM conversation_checkpoint"
            ).fetchall()
        # 多次完成的回答按最大消息编号合并成一次压缩，而不是逐轮各写一条。
        assert len(rows) == 1 and rows[0]["last_message"] == latest
    finally:
        app.close()


def test_answer_returns_while_background_learning_is_slow(tmp_path, vault):
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    blocked, release = Event(), Event()
    try:
        provider(app, 65536)
        with app.store.connect() as db:
            for turn in range(7):
                question = message(db, "用户", f"第 {turn} 个问题")
                message(db, "云仪", "回答", reply_to=question)

        def answer(prompt, *args, **kwargs):
            blocked.set()
            release.wait(10)
            return "[]"

        app.providers.answer = answer
        app.providers.context_budget = lambda db: ContextBudget(65536)
        app.chat.runtime = StubRuntime(lambda prompt, on_text: "答复。")

        with ThreadPoolExecutor(max_workers=1) as pool:
            # 第八轮回答只提交后台任务；提炼卡在模型调用上时也必须立即返回。
            pool.submit(app.handlers["chat.send"], text="第八个问题").result(timeout=10)

        assert blocked.wait(10)
        assert next(
            row for row in reversed(app.timeline()["messages"]) if row["role"] == "云仪"
        )["body"] == "答复。"
    finally:
        release.set()
        app.close()
