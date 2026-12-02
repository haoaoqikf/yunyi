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


def act(app, surface, action, **extra):
    return app.handlers["surface.act"](
        id=surface["id"], action=action, revision=surface["revision"], **extra
    )


def test_request_config_registers_a_surface_without_a_value(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "request_config", {"item": "github_token"})
        surface = data["surfaces"][0]
        assert surface["kind"] == "config"
        assert surface["phase"] == "pending"
        assert [action["id"] for action in surface["actions"]] == ["submit", "cancel"]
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
        surface = data["surfaces"][0]
        with pytest.raises(UserError, match="安全输入框"):
            act(app, surface, "submit", value="ghp_secret_value", via="form")
        assert vault.get("github") is None

        result = act(app, surface, "submit", value="ghp_secret_value", via="secret")
        assert result["applied"] is True
        assert result["surface"]["state"] == "已完成"
        assert vault.get("github") == "ghp_secret_value"

        done = app.handlers["timeline"]()
        surface = done["surfaces"][0]
        assert surface["state"] == "已完成"
        assert surface["phase"] == "settled"
        assert surface["actions"] == []
        assert surface["outcome"] == "已配置"
        assert surface["payload"]["filled"] is True
        assert done["messages"][-1]["body"] == "已保存GitHub 只读凭据。"
        assert done["messages"][-1]["detail"]["config"] == "github_token"

        ended = app.handlers["surface.act"](
            id=surface["id"],
            action="submit",
            revision=surface["revision"],
            value="ghp_other",
            via="secret",
        )
        assert ended["applied"] is False
        assert vault.get("github") == "ghp_secret_value"


def test_submitted_value_never_reaches_the_model(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "request_config", {"item": "github_token"})
        act(
            app,
            data["surfaces"][0],
            "submit",
            value="ghp_secret_value",
            via="secret",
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
        assert expired["phase"] == "settled"
        assert expired["actions"] == []
        late = app.handlers["surface.act"](
            id=id,
            action="submit",
            revision=expired["revision"],
            value="ghp_late",
            via="secret",
        )
        assert late["applied"] is False
        assert vault.get("github") is None


def test_plain_config_item_is_submitted_without_the_secret_channel(tmp_path, vault):
    exe = tmp_path / "adapter.exe"
    exe.write_text("x", encoding="utf-8")
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "request_config", {"item": "acp_adapter"})
        surface = data["surfaces"][0]
        assert surface["payload"]["form_type"] == "path"
        with pytest.raises(UserError, match="不需要安全输入"):
            act(app, surface, "submit", value=str(exe), via="secret")

        assert act(app, surface, "submit", value=str(exe), via="form")["applied"] is True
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
        surface = data["surfaces"][0]
        assert act(app, surface, "cancel")["applied"] is True
        done = app.handlers["timeline"]()["surfaces"][0]
        assert done["state"] == "已取消"
        assert done["actions"] == []
        again = app.handlers["surface.act"](
            id=done["id"], action="cancel", revision=done["revision"]
        )
        assert again["applied"] is False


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
        approval = [
            s for s in app.handlers["timeline"]()["surfaces"] if s["kind"] == "approval"
        ][-1]
        assert approval["actions"]
        assert act(app, approval, "allow")["applied"] is True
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
        approval = [
            s for s in app.handlers["timeline"]()["surfaces"] if s["kind"] == "approval"
        ][-1]
        assert act(app, approval, "allow")["applied"] is True
        assert app.handlers["timeline"]()["memories"][0]["enabled"] == 0
        assert [s for s in listed["surfaces"] if s["kind"] == "config"] == []
