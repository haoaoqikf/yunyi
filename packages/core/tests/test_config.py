"""配置权威层：清单、校验、留痕与撤销。"""

import json
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config as AlembicConfig
from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from yunyi_core.config import CONFIRM, Config, Item
from yunyi_core.errors import UserError

MIGRATIONS = Path(__file__).parents[1] / "migrations"


def make_dir(tmp_path, name="work"):
    path = tmp_path / name
    path.mkdir()
    return path


def test_each_item_declares_value_scope_and_form(store, vault):
    config = Config(store, vault)
    views = {view["name"]: view for view in config.snapshot()}
    assert set(views) == {
        "local_workspace",
        "github_repo",
        "github_token",
        "acp_adapter",
    }
    for view in views.values():
        assert view["label"] and view["affects"] in CONFIRM
        assert view["confirm"] == CONFIRM[view["affects"]]
        assert view["form"]
    assert views["github_token"]["form"] == "secret"
    assert views["github_token"]["configured"] is False


def test_affects_decides_confirmation_strength(store, vault):
    direct = Item("note", "备注", "answer", "note", form="text")
    config = Config(store, vault, items=(direct,))
    assert config.get("note")["confirm"] == "direct"
    assert config.set("note", "记得")["changed"] is True
    assert config.set("note", "记得")["changed"] is False


def test_invalid_value_keeps_previous_configuration(tmp_path, store, vault):
    work = make_dir(tmp_path)
    config = Config(store, vault)
    config.set("local_workspace", str(work))
    with pytest.raises(UserError):
        config.set("local_workspace", str(tmp_path / "不存在"))
    with pytest.raises(UserError):
        config.set("local_workspace", "相对/目录")
    assert config.get("local_workspace")["value"] == str(work.resolve())

    config.set("github_repo", "owner/repo")
    with pytest.raises(UserError):
        config.set("github_repo", "不是仓库")
    assert config.get("github_repo")["value"] == "owner/repo"


def test_adapter_requires_an_executable(tmp_path, store, vault):
    config = Config(store, vault)
    text = tmp_path / "适配器.txt"
    text.write_text("x", encoding="utf-8")
    with pytest.raises(UserError):
        config.set("acp_adapter", str(text))
    exe = tmp_path / "适配器.exe"
    exe.write_text("x", encoding="utf-8")
    assert config.set("acp_adapter", str(exe))["configured"] is True


def test_undo_restores_the_previous_value(tmp_path, store, vault):
    first, second = make_dir(tmp_path, "a"), make_dir(tmp_path, "b")
    config = Config(store, vault)
    config.set("local_workspace", str(first))
    config.set("local_workspace", str(second))

    assert config.undo()["item"] == "local_workspace"
    assert config.get("local_workspace")["value"] == str(first.resolve())
    undone = config.history()[0]
    assert undone["origin"] == "撤销"
    assert undone["old"] == str(second.resolve())
    assert undone["new"] == str(first.resolve())


def test_undo_without_history_is_rejected(store, vault):
    with pytest.raises(UserError, match="可撤销"):
        Config(store, vault).undo()


def test_secret_value_never_enters_records(store, vault):
    config = Config(store, vault)
    config.set("github_token", "ghp_1234567890")

    assert vault.get("github") == "ghp_1234567890"
    history = config.history()
    assert history[0]["new"] == "已配置"
    assert "ghp_" not in json.dumps(history, ensure_ascii=False)
    assert "ghp_" not in config.summary()
    assert "已配置" in config.summary()
    assert len(config.summary().splitlines()) <= 21
    with pytest.raises(UserError, match="凭据"):
        config.undo()


def test_clearing_a_value_is_recorded(store, vault):
    config = Config(store, vault)
    config.set("github_repo", "owner/repo")
    assert config.clear("github_repo")["configured"] is False
    assert config.get("github_repo")["value"] == ""


def test_unknown_item_is_rejected(store, vault):
    with pytest.raises(UserError, match="配置项"):
        Config(store, vault).set("没有这一项", "x")


def test_secret_format_is_bounded(store, vault):
    config = Config(store, vault)
    with pytest.raises(UserError):
        config.set("github_token", "ghp has space")
    with pytest.raises(UserError):
        config.set("github_token", "x" * 5000)
    assert config.get("github_token")["configured"] is False


def test_config_change_migration_round_trips(tmp_path):
    engine = create_engine(URL.create("sqlite", database=str(tmp_path / "m.db")))
    config = AlembicConfig()
    config.set_main_option("script_location", str(MIGRATIONS).replace("%", "%%"))

    def migrate(action, revision):
        with engine.begin() as connection:
            config.attributes["connection"] = connection
            getattr(command, action)(config, revision)

    try:
        migrate("upgrade", "head")
        migrate("downgrade", "0004")
        migrate("upgrade", "head")
    finally:
        engine.dispose()
