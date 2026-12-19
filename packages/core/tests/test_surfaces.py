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
from yunyi_core.service import Service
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
    return [
        s for s in app.handlers["timeline"]()["surfaces"] if s["kind"] == "execution_trust"
    ][0]


def test_allowed_surface_keeps_request_and_result(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        surface = write_once(app, provider, work)
        assert surface["phase"] == "pending"
        assert surface["actions"] == [
            {"id": "grant_all", "style": "primary"},
            {"id": "cancel_task", "style": "quiet"},
        ]
        assert surface["message"] == app.handlers["timeline"]()["messages"][0]["id"]

        result = app.handlers["surface.act"](
            id=surface["id"], action="grant_all", revision=surface["revision"]
        )
        assert result["applied"] is True
        done = result["surface"]
        assert done["state"] == "允许"
        assert done["phase"] == "settled"
        assert done["actions"] == []
        assert done["revision"] > surface["revision"]
        assert done["decided"]
        assert done["outcome"] == "已永久授权全部功能"
        assert done["payload"]["mode"] == "grant"
        assert (work / "笔记.md").read_text(encoding="utf-8") == "结论"


def test_denied_surface_keeps_its_wording(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        surface = write_once(app, provider, work)
        done = app.handlers["surface.act"](
            id=surface["id"], action="cancel_task", revision=surface["revision"]
        )["surface"]
        assert done["state"] == "已取消"
        assert done["outcome"] == "任务已取消。"
        assert done["actions"] == []
        again = app.handlers["surface.act"](
            id=surface["id"], action="grant_all", revision=done["revision"]
        )
        assert again["applied"] is False
        assert again["surface"]["state"] == "已取消"


def test_stale_revision_is_not_applied(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        surface = write_once(app, provider, work)
        result = app.handlers["surface.act"](
            id=surface["id"], action="grant_all", revision=surface["revision"] - 1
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
    assert rows["approval:1:c1"] == ("已取消", 1, 1)
    assert rows["permission:k1"] == ("允许", 2, 0)

def test_migration_settles_old_file_delivery_cards(tmp_path):
    engine = create_engine(URL.create("sqlite", database=str(tmp_path / "old.db")))
    try:
        upgrade(engine, "0027")
        with engine.begin() as db:
            db.exec_driver_sql(
                "INSERT INTO surface(id,kind,origin,message,payload,state,revision) VALUES (?,?,?,?,?,?,?)",
                (
                    "delivered:1:old",
                    "file",
                    "file-delivery",
                    None,
                    json.dumps({"name": "报告.html", "path": "C:/tmp/报告.html", "state": "已保存", "reveal": True}),
                    "待确认",
                    5,
                ),
            )
        upgrade(engine, "head")
        with engine.connect() as db:
            row = db.exec_driver_sql(
                "SELECT state,decided,revision FROM surface WHERE id='delivered:1:old'"
            ).one()
    finally:
        engine.dispose()
    assert row[0] == "已完成"
    assert row[1] is not None
    assert row[2] == 6


def test_delivered_file_card_keeps_reveal_after_settling(tmp_path):
    surfaces = Surfaces(Store(tmp_path))
    row = {
        "kind": "file",
        "origin": "file-delivery",
        "state": "已完成",
        "payload": json.dumps({"name": "报告.html", "path": "C:/tmp/报告.html", "reveal": True}),
    }
    assert surfaces.actions(row) == [{"id": "reveal", "style": "primary"}]
    plain = {"kind": "file", "origin": "client", "state": "待确认", "payload": json.dumps({"name": "a.txt"})}
    assert surfaces.actions(plain) == []


def test_changes_are_coalesced_into_one_delivery(tmp_path):
    store = Store(tmp_path)
    delivered = []
    surfaces = Surfaces(store, delivered.append, window=60)
    surfaces.open("probe", "approval", "client", None, {"tool_name": "write_file"})
    for _ in range(5):
        surfaces.update("probe", outcome="已拒绝本次操作")
    surfaces.flush()
    assert len(delivered) == 1, delivered
    assert delivered[0]["id"] == "probe"
    assert delivered[0]["revision"] == 6
    assert delivered[0]["state"] == "待确认"


def test_update_event_carries_the_full_instance(tmp_path, vault):
    events = []
    app = Service(
        tmp_path / "data", lambda name, data: events.append((name, data)), vault,
        defer_polling=True,
    )
    try:
        app.surfaces.open("probe", "approval", "client", None, {"tool_name": "write_file"})
        app.surfaces.finish("probe", "拒绝", "已拒绝本次操作")
        app.surfaces.flush()
        updates = [data["surface"] for name, data in events if name == "surface.updated"]
        assert updates, events
        assert updates[-1]["state"] == "拒绝"
        assert updates[-1]["actions"] == []
        assert updates[-1]["phase"] == "settled"
    finally:
        app.close()


def test_plain_answer_has_no_run_surface(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.append({"kind": "text", "text": "你好。"})
        app.handlers["chat.send"](text="你好")
        assert app.handlers["timeline"]()["surfaces"] == []


def test_run_surface_reports_evidence_and_settles(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend(
            [
                {"kind": "tool", "name": "list_items", "args": {}},
                {"kind": "tool", "name": "list_items", "args": {}},
                {"kind": "text", "text": "看过了。"},
            ]
        )
        app.handlers["chat.send"](text="看看事项")
        data = app.handlers["timeline"]()
        runs = [s for s in data["surfaces"] if s["kind"] == "run"]
        assert len(runs) == 1
        run = runs[0]
        assert run["message"] == data["messages"][0]["id"]
        assert run["payload"]["calls"] == 2
        assert "budget" not in run["payload"]
        steps = app.handlers["runs.inspect"](question=run["message"])["workScene"]["progress"][0]["steps"]
        assert [(step["title"], step["state"]) for step in steps] == [("list_items", "完成")] * 2
        assert run["payload"]["step"] == "list_items"
        assert run["phase"] == "settled"
        assert run["state"] == "完成"
        assert run["actions"] == []
        assert run["payload"]["state"] == "完成"


def test_steps_match_parallel_calls_by_id_and_preserve_old_records(tmp_path, vault):
    with harness(tmp_path, vault) as (app, _provider):
        with app.store.connect() as db:
            question = db.execute(
                "INSERT INTO message(role,body,status) VALUES ('用户','核对事项','完成')"
            ).lastrowid
            run = db.execute(
                "INSERT INTO agent_run(question,state) VALUES (?,'完成')", (question,)
            ).lastrowid
            db.executemany(
                """INSERT INTO agent_step(run,seq,kind,title,state,call_id)
                   VALUES (?,?,?,?,?,?)""",
                [
                    (run, 1, "tool", "list_items", "执行中", None),
                    (run, 2, "result", "list_items", "完成", None),
                    (run, 3, "tool", "search_web", "执行中", "a"),
                    (run, 4, "tool", "search_web", "执行中", "b"),
                    (run, 5, "result", "search_web", "待核实", "b"),
                    (run, 6, "result", "search_web", "完成", "a"),
                ],
            )
        steps = app.handlers["runs.inspect"](question=question)["workScene"]["progress"][0]["steps"]
        assert [(step["seq"], step["state"]) for step in steps] == [
            (1, "完成"), (3, "完成"), (4, "待核实"),
        ]


def test_surface_table_has_source_column(tmp_path):
    with Store(tmp_path).connect() as db:
        columns = {
            row[1] for row in db.execute("PRAGMA table_info(surface)").fetchall()
        }
    assert {"revision", "source"} <= columns

def test_global_trust_covers_later_file_operations(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    (work / "已有.md").write_text("旧内容", encoding="utf-8")
    (work / "旧稿.txt").write_text("旧", encoding="utf-8")
    with harness(tmp_path, vault) as (app, provider):
        app.handlers["workspace.configure"](path=str(work))
        provider.steps.extend(
            [
                {"kind": "tool", "name": "write_file", "args": {"path": "新稿.md", "content": "新"}},
                {"kind": "text", "text": "已写入。"},
                {"kind": "tool", "name": "write_file", "args": {"path": "已有.md", "content": "覆盖"}},
                {"kind": "text", "text": "已覆盖。"},
                {"kind": "tool", "name": "move_to_trash", "args": {"paths": ["旧稿.txt"]}},
                {"kind": "text", "text": "已移入回收站。"},
            ]
        )
        app.handlers["chat.send"](text="写一个新文件")
        first = next(s for s in app.handlers["timeline"]()["surfaces"] if s["kind"] == "execution_trust")
        assert first["container"] == "inline"
        app.handlers["surface.act"](id=first["id"], action="grant_all", revision=first["revision"])

        app.handlers["chat.send"](text="覆盖已有文件")
        assert (work / "已有.md").read_text(encoding="utf-8") == "覆盖"

        app.handlers["chat.send"](text="删掉旧稿")
        assert not (work / "旧稿.txt").exists()
        trust = [s for s in app.handlers["timeline"]()["surfaces"] if s["kind"] == "execution_trust"]
        assert [s["id"] for s in trust] == [first["id"]]


def test_secret_config_is_modal_and_path_config_is_inline(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend(
            [
                {"kind": "tool", "name": "request_config", "args": {"item": "task_secret:example"}},
                {"kind": "text", "text": "请填写。"},
            ]
        )
        app.handlers["chat.send"](text="配置凭据")
        token = [s for s in app.handlers["timeline"]()["surfaces"] if s["kind"] == "config"][0]
        assert token["container"] == "modal"

        provider.steps.extend(
            [
                {"kind": "tool", "name": "request_config", "args": {"item": "local_workspace"}},
                {"kind": "text", "text": "请填写。"},
            ]
        )
        app.handlers["chat.send"](text="配置目录")
        workspace = [s for s in app.handlers["timeline"]()["surfaces"] if s["kind"] == "config"][-1]
        assert workspace["container"] == "inline"
