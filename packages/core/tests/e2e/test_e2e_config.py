"""L1 配置：供应商生命周期与经对话实例完成的工作目录配置。"""

from e2e.harness import running


def test_provider_lifecycle_over_the_wire(tmp_path):
    with running(tmp_path, steps=[{"kind": "text", "text": "OK"}] * 3) as h:
        settings = h.core.request("settings")
        assert settings["default"] == {"id": h.provider_id, "model": "fake"}
        seeded = settings["providers"][0]
        assert seeded["has_key"] is True
        assert seeded["models"][0]["context_window"] == 262144

        assert h.core.request("provider.test") == {"connected": True}

        added = h.core.request(
            "provider.save",
            {
                "config": {
                    "name": "第二个假供应商",
                    "api": "openai",
                    "base_url": h.provider.base_url,
                    "models": [{"id": "fake2", "context_window": 32768}],
                },
                "key": "second-key",
            },
        )
        h.core.request("provider.select", {"id": added["id"], "model": "fake2"})
        assert h.core.request("settings")["default"]["model"] == "fake2"

        h.core.request("provider.delete", {"id": added["id"]})
        assert h.core.request("settings")["default"] is None
        assert h.vault.get(added["id"]) is None
        assert [item["id"] for item in h.core.request("settings")["providers"]] == [
            h.provider_id
        ]


def test_workspace_is_configured_in_conversation_and_can_be_undone(tmp_path):
    with running(
        tmp_path,
        steps=[{"kind": "tool", "name": "request_config",
                "args": {"item": "local_workspace"}},
               {"kind": "text", "text": "请填写工作目录。"}],
    ) as h:
        h.chat("帮我配置本地工作目录")
        card = h.surface("config")
        assert card["container"] == "inline"
        assert card["payload"]["form_type"] == "path"

        result = h.act(card, "submit", value=str(h.work), via="form")
        assert result["applied"] is True
        items = {item["name"]: item for item in h.core.request("config.list")["items"]}
        assert items["local_workspace"]["configured"] is True
        assert items["local_workspace"]["value"] == str(h.work.resolve())

        history = h.core.request("config.history")["items"]
        assert history and history[0]["item"] == "local_workspace"
        assert history[0]["origin"] == "用户"

        undone = h.core.request("config.undo")
        assert undone["undone"] == history[0]["id"]
        items = {item["name"]: item for item in h.core.request("config.list")["items"]}
        assert items["local_workspace"]["configured"] is False
        assert h.core.request("config.history")["items"][0]["origin"] == "撤销"
