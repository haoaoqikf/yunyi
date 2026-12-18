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
        "acp_adapter",
        "download_directory",
    }
    for view in views.values():
        assert view["label"] and view["affects"] in CONFIRM
        assert view["confirm"] == CONFIRM[view["affects"]]
        assert view["form"]
    assert config.get("task_secret:sample")["form"] == "secret"
    assert config.get("task_secret:sample")["configured"] is False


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
    config.set("task_secret:sample", "ghp_1234567890")

    assert vault.get("task_secret:sample") == "ghp_1234567890"
    history = config.history()
    assert history[0]["new"] == "已配置"
    assert "ghp_" not in json.dumps(history, ensure_ascii=False)
    assert "ghp_" not in config.summary()
    assert config.get("task_secret:sample")["configured"]
    assert len(config.summary().splitlines()) <= 21
    with pytest.raises(UserError, match="凭据"):
        config.undo()


def test_clearing_a_value_is_recorded(store, vault):
    config = Config(store, vault)


def test_unknown_item_is_rejected(store, vault):
    with pytest.raises(UserError, match="配置项"):
        Config(store, vault).set("没有这一项", "x")


def test_secret_format_is_bounded(store, vault):
    config = Config(store, vault)
    with pytest.raises(UserError):
        config.set("task_secret:sample", "ghp has space")
    with pytest.raises(UserError):
        config.set("task_secret:sample", "x" * 5000)
    assert config.get("task_secret:sample")["configured"] is False


def test_config_change_migration_round_trips(tmp_path):
    engine = create_engine(URL.create("sqlite", database=str(tmp_path / "m.db")))
    config = AlembicConfig()
    config.set_main_option("script_location", str(MIGRATIONS).replace("%", "%%"))

    def migrate(action, revision):
        with engine.begin() as connection:
            config.attributes["connection"] = connection
            getattr(command, action)(config, revision)

    try:
        migrate("upgrade", "0005")
        migrate("downgrade", "0004")
        migrate("upgrade", "0005")
    finally:
        engine.dispose()


def test_stale_config_undo_cannot_override_newer_value_even_if_equal(tmp_path, vault):
    from yunyi_core.service import Service

    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    try:
        first, second = make_dir(tmp_path, "a"), make_dir(tmp_path, "b")
        app.handlers["workspace.configure"](path=str(first))
        original = app.handlers["config.history"]()["items"][0]
        app.handlers["workspace.configure"](path=str(second))
        app.handlers["workspace.configure"](path=str(first))
        before = app.handlers["config.history"]()["items"]

        with pytest.raises(UserError, match="配置已变化"):
            app.handlers["config.undo"](change=original["id"])
        assert app.config.get("local_workspace")["value"] == str(first.resolve())
        assert app.handlers["config.history"]()["items"] == before
    finally:
        app.close()


def test_latest_config_undo_logs_once_and_replay_cannot_restore_new_value(tmp_path, vault):
    from yunyi_core.service import Service

    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    try:
        first, second = make_dir(tmp_path, "a"), make_dir(tmp_path, "b")
        exports = make_dir(tmp_path, "exports")
        app.handlers["workspace.configure"](path=str(first))
        app.handlers["workspace.configure"](path=str(second))
        latest = app.handlers["config.history"]()["items"][0]
        app.config.set("download_directory", str(exports))

        result = app.handlers["config.undo"](change=latest["id"])
        assert result["undone"] == latest["id"]
        assert app.config.get("local_workspace")["value"] == str(first.resolve())
        assert app.config.get("download_directory")["value"] == str(exports.resolve())
        history = app.handlers["config.history"]()["items"]
        assert [(row["old"], row["new"]) for row in history if row["origin"] == "撤销"] == [
            (str(second.resolve()), str(first.resolve())),
        ]

        with pytest.raises(UserError, match="可撤销"):
            app.handlers["config.undo"](change=latest["id"])
        with pytest.raises(UserError, match="可撤销"):
            app.handlers["config.undo"]()
        assert app.config.get("local_workspace")["value"] == str(first.resolve())
        assert app.handlers["config.history"]()["items"] == history
    finally:
        app.close()


@pytest.mark.parametrize("legacy", [False, True])
def test_pending_directory_form_cannot_overwrite_a_newer_setting(tmp_path, vault, monkeypatch, legacy):
    from support import harness
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "_poll", lambda self: None)
    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    prior = make_dir(tmp_path, "first")
    latest = make_dir(tmp_path, "second")
    outdated = make_dir(tmp_path, "outdated")
    with harness(tmp_path, vault) as (app, provider):
        app.discovery.changed = lambda: None
        set_directory = app.handlers["workspace.configure"]
        set_directory(path=str(prior))

        def request_form():
            provider.steps.extend([
                {"kind": "tool", "name": "request_config", "args": {"item": "local_workspace"}},
                {"kind": "text", "text": "请选择目录。"},
            ])
            item = app.handlers["chat.send"](text="修改默认工作目录")["id"]
            return next(row for row in app.handlers["timeline"]()["surfaces"]
                        if row["kind"] == "config" and row["message"] == item)

        old = request_form()
        if legacy:
            # An already-persisted pre-upgrade form has no settings basis.
            with app.store.connect() as db:
                db.execute("UPDATE surface SET ref=NULL WHERE id=?", (old["id"],))
        set_directory(path=str(latest))
        set_directory(path=str(prior))  # returning to the same value still changed revision
        fresh = request_form()
        act = app.handlers["surface.act"]
        denied = act(id=old["id"], revision=old["revision"], action="submit", value=str(outdated), via="form")
        assert denied["applied"] is False
        assert denied["surface"]["state"] == "已过期"
        assert denied["surface"]["outcome"] == "配置已变化，请重新打开表单。"
        assert app.config.get("local_workspace")["value"] == str(prior.resolve())

        applied = act(id=fresh["id"], revision=fresh["revision"], action="submit", value=str(latest), via="form")
        assert applied["applied"] is True
        assert applied["surface"]["state"] == "已完成"
        assert app.config.get("local_workspace")["value"] == str(latest.resolve())
        assert not any(outdated.name == Path(row["new"]).name for row in app.config.history())
