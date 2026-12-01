"""配置类交互实例与凭据通道的端到端回归。"""

import json

import pytest
from support import harness
from yunyi_core.errors import UserError


def ask(app, provider, name, args, text="好的。"):
    provider.steps.extend(
        [
            {"kind": "tool", "name": name, "args": args},
            {"kind": "text", "text": text},
        ]
    )
    app.handlers["chat.send"](text="帮我配置一下")
    return app.handlers["timeline"]()


def test_request_config_registers_a_surface_without_a_value(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "request_config", {"item": "github_token"})
        surface = data["surfaces"][0]
        assert surface["kind"] == "config"
        assert surface["can_decide"] is True
        assert surface["message"] == data["messages"][0]["id"]
        assert surface["payload"] == {
            "item": "github_token",
            "label": "GitHub 只读凭据",
            "action": "configure",
            "form_type": "secret",
            "fields": ["GitHub 只读凭据"],
            "options": [],
            "hint": "限定到该仓库的只读令牌，由安全输入框直接提交。",
            "filled": False,
            "note": "",
        }


def test_secret_must_use_the_secure_channel(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "request_config", {"item": "github_token"})
        id = data["surfaces"][0]["id"]
        with pytest.raises(UserError, match="安全输入框"):
            app.handlers["config.submit"](id=id, value="ghp_secret_value")
        assert vault.get("github") is None

        result = app.handlers["config.secret"](id=id, value="ghp_secret_value")
        assert result == {"item": "github_token", "configured": True}
        assert vault.get("github") == "ghp_secret_value"

        done = app.handlers["timeline"]()
        surface = done["surfaces"][0]
        assert surface["state"] == "已完成"
        assert surface["can_decide"] is False
        assert surface["outcome"] == "已配置"
        assert surface["payload"]["filled"] is True
        assert done["messages"][-1]["body"] == "已保存GitHub 只读凭据。"
        assert done["messages"][-1]["detail"]["config"] == "github_token"

        with pytest.raises(UserError, match="已结束"):
            app.handlers["config.secret"](id=id, value="ghp_other")


def test_submitted_value_never_reaches_the_model(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "request_config", {"item": "github_token"})
        app.handlers["config.secret"](
            id=data["surfaces"][0]["id"], value="ghp_secret_value"
        )
        ask(app, provider, "list_config", {})
        sent = json.dumps(provider.requests, ensure_ascii=False)
        assert "ghp_secret_value" not in sent
        assert "github_token" in sent
        assert "已配置" in sent
        assert "ghp_secret_value" not in json.dumps(
            app.handlers["timeline"](), ensure_ascii=False
        )


def test_expired_config_surface_is_not_actionable(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "request_config", {"item": "github_token"})
        id = data["surfaces"][0]["id"]
        with app.store.connect() as db:
            db.execute(
                "UPDATE surface SET created=datetime('now','-2 hours') WHERE id=?",
                (id,),
            )
        expired = app.handlers["timeline"]()["surfaces"][0]
        assert expired["state"] == "已过期"
        assert expired["can_decide"] is False
        with pytest.raises(UserError, match="已结束"):
            app.handlers["config.secret"](id=id, value="ghp_late")


def test_plain_config_item_is_submitted_without_the_secret_channel(tmp_path, vault):
    exe = tmp_path / "adapter.exe"
    exe.write_text("x", encoding="utf-8")
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "request_config", {"item": "acp_adapter"})
        surface = data["surfaces"][0]
        assert surface["payload"]["form_type"] == "path"
        with pytest.raises(UserError, match="不需要安全输入"):
            app.handlers["config.secret"](id=surface["id"], value=str(exe))

        assert app.handlers["config.submit"](
            id=surface["id"], value=str(exe)
        )["configured"] is True
        assert app.handlers["config.list"]()["items"][3]["value"] == str(exe)


def test_boundary_config_is_requested_instead_of_written(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        data = ask(
            app,
            provider,
            "configure_item",
            {"name": "github_repo", "value": "owner/repo"},
        )
        surface = data["surfaces"][0]
        assert surface["kind"] == "config"
        assert surface["payload"]["item"] == "github_repo"
        assert app.handlers["config.list"]()["items"][1]["configured"] is False


def test_config_request_can_be_cancelled(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "request_config", {"item": "github_token"})
        id = data["surfaces"][0]["id"]
        app.handlers["config.cancel"](id=id)
        surface = app.handlers["timeline"]()["surfaces"][0]
        assert surface["state"] == "已取消"
        assert surface["can_decide"] is False
        with pytest.raises(UserError, match="已结束"):
            app.handlers["config.cancel"](id=id)


def test_configuration_summary_reaches_the_model_without_values(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        app.config.set("github_token", "ghp_zzz_secret")
        provider.steps.append({"kind": "text", "text": "好。"})
        app.handlers["chat.send"](text="你好")
        sent = json.dumps(provider.requests, ensure_ascii=False)
        assert "当前配置" in sent
        assert "GitHub 只读凭据" in sent
        assert "ghp_zzz_secret" not in sent


def test_github_configuration_goes_through_the_audit(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        with pytest.raises(UserError, match="只读 GitHub 凭据"):
            app.handlers["github.configure"](repo="owner/repo")
        with app.store.connect() as db:
            db.execute(
                "INSERT INTO settings VALUES ('covered_through','\"2026-01-01\"')"
                " ON CONFLICT(name) DO UPDATE SET value=excluded.value"
            )
        app.handlers["github.configure"](repo="Owner/Repo", key="ghp_token")
        items = {item["name"]: item for item in app.handlers["config.list"]()["items"]}
        assert items["github_repo"]["value"] == "owner/repo"
        assert items["github_token"]["configured"] is True
        assert vault.get("github") == "ghp_token"
        with app.store.connect() as db:
            covered = db.execute(
                "SELECT value FROM settings WHERE name='covered_through'"
            ).fetchone()[0]
        assert covered == "null"
        assert [c["origin"] for c in app.handlers["config.history"]()["items"]] == [
            "用户",
            "用户",
        ]


def test_workspace_configuration_keeps_the_old_rpc_shape(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    with harness(tmp_path, vault) as (app, provider):
        assert app.handlers["workspace.configure"](path=str(work)) == {
            "workspace": str(work.resolve())
        }
        assert app.handlers["workspace.configure"](path="") == {"workspace": ""}


def test_memories_are_listed_revised_and_disabled_in_conversation(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        saved = app.handlers["memory.save"](rule="我偏好简短的周报")
        memory_id = saved["id"]

        listed = ask(app, provider, "list_memories", {})
        assert json.dumps(provider.requests, ensure_ascii=False).count("我偏好简短的周报")

        provider.steps.extend(
            [
                {
                    "kind": "tool",
                    "name": "revise_memory",
                    "args": {"id": memory_id, "rule": "我偏好周一汇总的周报"},
                },
                {"kind": "text", "text": "已改。"},
            ]
        )
        app.handlers["chat.send"](text="把那条偏好改成周一汇总")
        approval = app.handlers["timeline"]()["surfaces"][-1]
        assert approval["can_decide"] is True
        app.handlers["surface.decide"](id=approval["id"], allow=True)
        rules = [m["rule"] for m in app.handlers["timeline"]()["memories"]]
        assert rules == ["我偏好周一汇总的周报"]

        provider.steps.extend(
            [
                {
                    "kind": "tool",
                    "name": "disable_memory",
                    "args": {"id": memory_id},
                },
                {"kind": "text", "text": "已停用。"},
            ]
        )
        app.handlers["chat.send"](text="停用这条偏好")
        approval = app.handlers["timeline"]()["surfaces"][-1]
        app.handlers["surface.decide"](id=approval["id"], allow=True)
        assert app.handlers["timeline"]()["memories"][0]["enabled"] == 0
        assert listed["surfaces"] == []
