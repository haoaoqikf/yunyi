from pathlib import Path
import json
import sys
from zipfile import ZipFile

import pytest

from yunyi_core.acp_catalog import AdapterCatalog, CATALOG, NODE, _unpack_runtime, clean_env, default_command, default_preference, explicit_agent
from yunyi_core.delegation import Delegations
from yunyi_core.errors import UserError
from yunyi_core.storage import save_setting, setting


def test_strict_named_executor_and_defaults():
    assert default_command("以后编程任务默认用 Codex。") == "codex"
    assert default_command("Codex 和 Claude Code 默认哪个？") is None
    assert default_preference("现在默认用哪个编程执行器？") == ("status", "")
    assert default_preference("清除默认执行器") == ("clear", "")
    assert default_preference("如何清除默认执行器？") is None
    assert explicit_agent("让 Claude Code 检查这个项目") == "claude"
    assert explicit_agent("把这件事交给 Codex") == "codex"
    assert explicit_agent("用 Codex 怎么接入？") is None
    assert explicit_agent("解释一下「用 Codex 检查代码」") is None
    assert explicit_agent("帮我修这个 Bug") is None


def test_cache_only_accepts_expected_package_identity(tmp_path, monkeypatch):
    catalog = AdapterCatalog(tmp_path)
    node = Path(sys.executable)
    monkeypatch.setattr(catalog, "_node", lambda: node)
    monkeypatch.setattr(catalog, "_global_paths", lambda _: iter(()))
    monkeypatch.setattr("yunyi_core.acp_catalog._path_dirs", lambda: [])
    package = catalog._managed_package("codex")
    (package / "dist").mkdir(parents=True)
    (package / "dist/index.js").touch()
    manifest = package / "package.json"
    manifest.write_text('{"name":"untrusted","bin":{"codex-acp":"bad.js"}}', encoding="utf-8")
    assert catalog.resolve("codex") is None
    manifest.write_text(json.dumps({"name": CATALOG["codex"][2]}), encoding="utf-8")
    assert catalog.resolve("codex") is None
    manifest.write_text(json.dumps({"name": CATALOG["codex"][2], "version": CATALOG["codex"][3]}), encoding="utf-8")
    assert catalog.resolve("codex") == (str(node), (str(package / "dist/index.js"),))


def test_discovery_and_default_do_not_install_or_switch(tmp_path, store, monkeypatch):
    events = []
    manager = Delegations(store, lambda *_: None)
    monkeypatch.setattr(manager.catalog, "resolve", lambda agent, _: (agent, ()) if agent == "claude" else None)
    monkeypatch.setattr(manager.catalog, "install", lambda agent, _: events.append(agent))
    try:
        assert manager.status()["default"] == ""
        manager.choose_default("codex")
        prepared = manager.prepare("普通委托")["id"]
        explicitly_named = manager.prepare("委托", executor="claude")["id"]
        manager.choose_default("claude")
        with pytest.raises(UserError, match="Codex"):
            manager.check_directory(str(tmp_path), prepared)
        assert manager.check_directory(str(tmp_path), explicitly_named)[-1] == "claude"
        assert manager.check_directory(str(tmp_path), prepared, "claude")[-1] == "claude"
        with store.connect() as db:
            assert tuple(db.execute("SELECT executor FROM delegation WHERE id=?", (prepared,)).fetchone()) == ("codex",)
            assert setting(db, "acp_default_executor") == "claude"
        assert events == []
    finally:
        manager.close()


def test_reject_archive_traversal(tmp_path):
    archive = tmp_path / "runtime.zip"
    with ZipFile(archive, "w") as f:
        f.writestr(f"{NODE}/../outside", "not allowed")
    with pytest.raises(UserError, match="压缩包"):
        _unpack_runtime(archive, tmp_path / "out")
    assert not (tmp_path / "out/outside").exists()


def test_provider_environment_does_not_pass_other_credentials(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY","wrong-provider")
    monkeypatch.setenv("CODEX_API_KEY","codex-own")
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN","claude-own")
    assert "OPENAI_API_KEY" not in clean_env("codex")
    assert clean_env("codex")["CODEX_API_KEY"] == "codex-own"
    assert "CLAUDE_CODE_OAUTH_TOKEN" not in clean_env("codex")
    assert clean_env("claude")["CLAUDE_CODE_OAUTH_TOKEN"] == "claude-own"
    assert "CODEX_API_KEY" not in clean_env("claude")


def test_named_task_skips_ordinary_qa_and_preserves_default(store, vault):
    from yunyi_core.service import Service

    app = Service(store.path.parent, lambda *_: None, vault, defer_polling=True)
    try:
        with store.connect() as db:
            save_setting(db, "adapter", str(Path(sys.executable)))
        app.send("以后编程任务默认用 Claude Code")
        app.send("让 Codex 检查这个项目的测试")
        task = app.timeline()["tasks"][0]
        assert task["executor"] == "codex" and task["state"] == "等待确认"
        assert task["goal"] == "检查这个项目的测试"
        assert app.tasks.status()["default"] == "claude"
        assert "acp" not in app.settings()
        read = app.send("现在默认用哪个编程执行器？")["reply_id"]
        cleared = app.send("清除默认执行器")["reply_id"]
        empty = app.send("查看当前默认编程执行器")["reply_id"]
        assert app.tasks.status()["default"] == ""
        assert app.timeline()["tasks"][0]["executor"] == "codex"
        with store.connect() as db:
            replies = {k: db.execute("SELECT body FROM message WHERE id=?", (k,)).fetchone()[0]
                       for k in (read, cleared, empty)}
        assert replies[read] == "编程委托默认使用 Claude Code。"
        assert replies[cleared].startswith("已清除默认执行器")
        assert replies[empty].startswith("还没有设置默认执行器")
        prepared = app.tasks.prepare("新的未点名任务")["id"]
        assert next(task for task in app.timeline()["tasks"] if task["id"] == prepared)["executor"] == ""
        with pytest.raises(UserError, match="请选择"):
            app.tasks.check_directory(str(store.path.parent), prepared)
    finally:
        app.close()
