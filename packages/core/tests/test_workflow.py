import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from support import harness
from yunyi_core.service import Service
from yunyi_core.errors import UserError
from yunyi_core.storage import Store


def test_delegation_is_prepared_by_tool_and_waits_for_directory(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend(
            [
                {
                    "kind": "tool",
                    "name": "prepare_delegation",
                    "args": {"goal": "检查本地测试\n汇总结果"},
                },
                {"kind": "text", "text": "已准备委托，等待你确认工作目录。"},
            ]
        )
        app.handlers["chat.send"](text="帮我检查本地测试并汇总结果")
        data = app.handlers["timeline"]()
        assert data["tasks"][0]["state"] == "等待确认"
        assert data["tasks"][0]["goal"] == "检查本地测试\n汇总结果"
        assert data["messages"][-1]["body"] == "已准备委托，等待你确认工作目录。"


def test_pre_release_store_leaves_old_revision_intact(tmp_path):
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
    with pytest.raises(UserError, match="新的数据目录"):
        Store(tmp_path)
    with engine.connect() as db:
        assert db.exec_driver_sql("SELECT version_num FROM alembic_version").scalar() == "0001"
        assert db.exec_driver_sql("SELECT rule FROM memory WHERE source=1").scalar() == "提醒我"
    engine.dispose()
