import json

import httpx
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from yunyi_core.service import Service
from yunyi_core.errors import UserError
from yunyi_core.storage import Store


def test_chat_explicit_delegation_prepares_without_execution(tmp_path, vault):
    app = Service(tmp_path, lambda *_: None, vault)
    try:
        send = app.handlers["chat.send"]
        task = send(text="委托任务：检查本地测试\n汇总结果")
        timeline = app.handlers["timeline"]()
        assert [(m["body"], m["detail"]["task"]) for m in timeline["messages"]] == [
            ("检查本地测试\n汇总结果", task["id"])
        ]
        assert timeline["tasks"][0]["state"] == "等待确认"
        with pytest.raises(UserError, match="任务目标"):
            send(text="委托任务： ")
        app.chat.send = lambda *args: args[0]
        assert send(text="什么叫委托任务：目标？") == "什么叫委托任务：目标？"
    finally:
        app.close()


def test_normal_chat_entry_follow_switch_model_and_clarify(tmp_path, vault):
    app = Service(tmp_path, lambda *_: None, vault)
    requests = []

    def endpoint(req):
        body = json.loads(req.content)
        requests.append((req.url.host, body["model"], body["messages"][0]["content"]))
        return httpx.Response(
            200,
            json={
                "id": "r",
                "model": body["model"],
                "created": 0,
                "object": "chat.completion",
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": "已查询"},
                        "finish_reason": "stop",
                    }
                ],
            },
        )

    try:
        app.providers.transport = httpx.MockTransport(endpoint)
        app.handlers["github.configure"](repo="owner/repo", key="fixture")
        for n in (42, 43):
            res = app.handlers["chat.send"](text=f"帮我关注 owner/repo#{n}，等评审 {n}")
            assert res["item"] == f"owner/repo#{n}"
        for name in ("first", "second"):
            id = app.handlers["provider.save"](
                config={
                    "name": name,
                    "api": "openai",
                    "base_url": f"https://{name}.example/v1",
                    "models": [name],
                },
                key="fixture",
            )["id"]
            app.handlers["provider.select"](id=id, model=name)
            if name == "first":
                app.handlers["chat.send"](text="#42 的进展")
            else:
                app.handlers["chat.send"](text="刚才那个在等什么")
                app.handlers["chat.send"](text="#42")
        assert [r[:2] for r in requests] == [
            ("first.example", "first"),
            ("second.example", "second"),
        ]
        assert "等评审 42" in requests[-1][2] and "刚才那个在等什么" in requests[-1][2]
        assert "等评审 43" not in requests[-1][2]
    finally:
        app.close()


def test_upgrade_first_revision_preserves_rules(tmp_path):
    from pathlib import Path

    config = Config()
    config.set_main_option(
        "script_location", str(Path(__file__).parents[1] / "migrations")
    )
    engine = create_engine(
        URL.create("sqlite", database=str(tmp_path / "yunyi.sqlite3"))
    )
    with engine.begin() as db:
        config.attributes["connection"] = db
        command.upgrade(config, "0001")
        db.exec_driver_sql("INSERT INTO item(id,reason) VALUES ('o/r#1','审查')")
        db.exec_driver_sql(
            "INSERT INTO message(id,role,body,status) VALUES (1,'用户','提醒我','完成')"
        )
        db.exec_driver_sql(
            "INSERT INTO memory(item,rule,enabled,source) VALUES ('o/r#1','提醒我',1,1)"
        )
    engine.dispose()
    with Store(tmp_path).connect() as db:
        rule = db.execute("SELECT * FROM memory").fetchone()
        assert rule["kind"] == "reminder" and rule["source"] == 1
        assert (
            db.execute("SELECT body FROM message WHERE id=1").fetchone()[0] == "提醒我"
        )
