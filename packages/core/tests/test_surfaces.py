"""交互实例的登记、动作、版本与重启语义。"""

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
from yunyi_core.surfaces import Surfaces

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
        assert surface["phase"] == "pending"
        assert surface["actions"] == [
            {"id": "allow", "style": "primary"},
            {"id": "deny", "style": "quiet"},
        ]
        assert surface["message"] == app.handlers["timeline"]()["messages"][0]["id"]

        result = app.handlers["surface.act"](
            id=surface["id"], action="allow", revision=surface["revision"]
        )
        assert result["applied"] is True
        done = result["surface"]
        assert done["state"] == "允许"
        assert done["phase"] == "settled"
        assert done["actions"] == []
        assert done["revision"] > surface["revision"]
        assert done["decided"]
        assert done["outcome"] == "执行完成"
        assert done["payload"]["tool_name"] == "write_file"
        assert (work / "笔记.md").read_text(encoding="utf-8") == "结论"


def test_denied_surface_keeps_its_wording(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        surface = write_once(app, provider, work)
        done = app.handlers["surface.act"](
            id=surface["id"], action="deny", revision=surface["revision"]
        )["surface"]
        assert done["state"] == "拒绝"
        assert done["outcome"] == "已拒绝本次操作"
        assert done["actions"] == []
        again = app.handlers["surface.act"](
            id=surface["id"], action="allow", revision=done["revision"]
        )
        assert again["applied"] is False
        assert again["surface"]["state"] == "拒绝"


def test_stale_revision_is_not_applied(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        surface = write_once(app, provider, work)
        result = app.handlers["surface.act"](
            id=surface["id"], action="allow", revision=surface["revision"] - 1
        )
        assert result["applied"] is False
        assert result["surface"]["state"] == "待确认"
        assert result["surface"]["actions"]
        assert not (work / "笔记.md").exists()


def test_unknown_kind_and_extra_fields_are_rejected(tmp_path):
    surfaces = Surfaces(Store(tmp_path))
    with pytest.raises(UserError, match="尚未登记"):
        surfaces.open("s1", "carousel", "model", None, {"title": "轮播"})
    with pytest.raises(UserError, match="不符合"):
        surfaces.open(
            "s2",
            "approval",
            "client",
            None,
            {"tool_name": "write_file", "severity": "low"},
        )
    with surfaces.store.connect() as db:
        assert db.execute("SELECT COUNT(*) FROM surface").fetchone()[0] == 0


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
        surfaces = Surfaces(store)
        row = surfaces.get("permission:gone")
        assert row["state"] == "已中断"
        assert row["revision"] == 1
        assert surfaces.project(row)["actions"] == []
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
                r[0]: (r[1], r[2], r[3])
                for r in db.exec_driver_sql("SELECT id,state,message,revision FROM surface")
            }
    finally:
        engine.dispose()
    assert rows["approval:1:c1"] == ("待确认", 1, 0)
    assert rows["permission:k1"] == ("允许", 2, 0)
