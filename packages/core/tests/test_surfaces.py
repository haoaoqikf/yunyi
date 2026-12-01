"""交互实例的登记、决定与重启语义。"""

import json
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from support import harness
from yunyi_core.delegation import Delegations
from yunyi_core.errors import UserError
from yunyi_core.storage import Store

MIGRATIONS = Path(__file__).parents[1] / "migrations"


def upgrade(engine, revision):
    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS).replace("%", "%%"))
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, revision)


def write_once(app, provider, work):
    app.handlers["workspace.configure"](path=str(work))
    provider.steps.extend(
        [
            {
                "kind": "tool",
                "name": "write_file",
                "args": {"path": "笔记.md", "content": "结论"},
            },
            {"kind": "text", "text": "已写入。"},
        ]
    )
    app.handlers["chat.send"](text="把结论写到 笔记.md")
    return app.handlers["timeline"]()["surfaces"][0]


def test_allowed_surface_keeps_request_and_result(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        surface = write_once(app, provider, work)
        assert surface["can_decide"] is True
        assert surface["message"] == app.handlers["timeline"]()["messages"][0]["id"]

        app.handlers["surface.decide"](id=surface["id"], allow=True)
        done = app.handlers["timeline"]()["surfaces"][0]
        assert done["state"] == "允许"
        assert done["can_decide"] is False
        assert done["decided"]
        assert done["outcome"] == "执行完成"
        assert done["payload"]["tool_name"] == "write_file"
        assert (work / "笔记.md").read_text(encoding="utf-8") == "结论"


def test_denied_surface_keeps_its_wording(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        surface = write_once(app, provider, work)
        app.handlers["surface.decide"](id=surface["id"], allow=False)
        done = app.handlers["timeline"]()["surfaces"][0]
        assert done["state"] == "拒绝"
        assert done["outcome"] == "已拒绝本次操作"
        assert done["can_decide"] is False
        with pytest.raises(UserError):
            app.handlers["surface.decide"](id=surface["id"], allow=True)


def test_delegation_surface_interrupts_on_restart(tmp_path):
    store = Store(tmp_path)
    with store.connect() as db:
        db.execute(
            "INSERT INTO surface(id,kind,origin,message,payload,state) VALUES (?,?,?,?,?,?)",
            (
                "permission:gone",
                "approval",
                "client",
                None,
                json.dumps({"task": 1, "permission": "gone"}),
                "待确认",
            ),
        )
    delegations = Delegations(store, lambda *_: None)
    try:
        with store.connect() as db:
            row = db.execute(
                "SELECT state FROM surface WHERE id='permission:gone'"
            ).fetchone()
        assert row[0] == "已中断"
    finally:
        delegations.close()

def test_backfill_turns_old_records_into_surfaces(tmp_path):
    engine = create_engine(URL.create("sqlite", database=str(tmp_path / "old.db")))
    try:
        upgrade(engine, "0003")
        with engine.begin() as db:
            db.exec_driver_sql(
                "INSERT INTO message(id,role,body,status) VALUES (1,'用户','写文件','等待授权')"
            )
            db.exec_driver_sql(
                "INSERT INTO agent_run(id,question,state) VALUES (1,1,'等待授权')"
            )
            db.exec_driver_sql(
                "INSERT INTO approval(id,run,tool_call_id,tool_name,args,target,state) "
                "VALUES ('1:c1',1,'c1','write_file','{}','\"笔记.md\"','待确认')"
            )
            db.exec_driver_sql(
                "INSERT INTO message(id,role,body,status,detail) VALUES (2,'委托','工具操作','完成',"
                "'{\"task\":1,\"permission\":\"k1\",\"target\":[\"a.txt\"]}')"
            )
            db.exec_driver_sql(
                "INSERT INTO message(id,role,body,status,detail) VALUES (3,'委托','已允许本次操作','完成',"
                "'{\"task\":1,\"resolved\":\"k1\"}')"
            )
        upgrade(engine, "head")
        with engine.connect() as db:
            rows = {
                r[0]: (r[1], r[2])
                for r in db.exec_driver_sql("SELECT id,state,message FROM surface")
            }
    finally:
        engine.dispose()
    assert rows["approval:1:c1"] == ("待确认", 1)
    assert rows["permission:k1"] == ("允许", 2)
