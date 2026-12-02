import json
from uuid import uuid4

import httpx2
import pytest
from fixtures.fake_provider import FakeProvider
from support import harness
from yunyi_core.errors import UserError
from yunyi_core.providers import Providers, Vault, claude_config

CONFIG = {
    "name": "兼容网关",
    "api": "openai",
    "base_url": "https://unit.example/v1",
    "models": [{"id": "m1"}, {"id": "m2", "context_window": 8192}],
}


@pytest.mark.parametrize("api", ["anthropic", "openai"])
def test_both_protocols_send_only_selected_credentials(store, vault, api, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_CUSTOM_HEADERS", "X-Foreign: unrelated-secret")
    monkeypatch.setenv("OPENAI_ORG_ID", "unrelated-org")
    monkeypatch.setenv("OPENAI_PROJECT_ID", "unrelated-project")
    with FakeProvider(api, [{"kind": "text", "text": "好"}]) as provider:
        manager = Providers(store, vault)
        pid = manager.save(
            {**CONFIG, "api": api, "base_url": provider.base_url}, key="sample-key"
        )["id"]
        manager.select(pid, "m2")
        with manager.store.connect() as db:
            assert manager.context_budget(db).window == 8192
        assert manager.answer("问题") == "好"
        assert len(provider.requests) == 1
        headers = {k.lower(): v for k, v in provider.requests[0]["headers"].items()}
        assert "x-foreign" not in headers and "openai-organization" not in headers
        assert "openai-project" not in headers
        if api == "anthropic":
            assert headers["x-api-key"] == "sample-key"
            assert "authorization" not in headers
        else:
            assert headers["authorization"] == "Bearer sample-key"
            assert "x-api-key" not in headers
        body = provider.requests[0]["body"]
        assert body["model"] == "m2"


@pytest.mark.parametrize(
    "status,hint", [(401, "认证"), (500, "HTTP 500")]
)
def test_provider_errors_are_mapped_without_leaking_keys(store, vault, status, hint, caplog):
    with FakeProvider("openai", [], fail_status=status) as provider:
        manager = Providers(store, vault)
        pid = manager.save({**CONFIG, "base_url": provider.base_url}, key="sample-key")["id"]
        manager.select(pid, "m1")
        with pytest.raises(UserError, match=hint) as exc:
            manager.answer("问题")
    assert "sample-key" not in str(exc.value) + caplog.text + json.dumps(manager.settings())


def test_connection_failure_is_reported(store, vault):
    manager = Providers(store, vault)
    pid = manager.save({**CONFIG, "base_url": "http://127.0.0.1:1/v1"}, key="sample-key")["id"]
    manager.select(pid, "m1")
    with pytest.raises(UserError, match="无法连接"):
        manager.answer("问题")


def test_go_session_is_stable_per_provider(store, vault):
    seen = []

    def endpoint(request):
        seen.append(request.headers["x-opencode-session"])
        return httpx2.Response(
            200,
            json={
                "id": "r",
                "object": "chat.completion",
                "created": 0,
                "model": "m1",
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": "好"},
                        "finish_reason": "stop",
                    }
                ],
            },
        )

    manager = Providers(store, vault, httpx2.MockTransport(endpoint))
    config = {**CONFIG, "base_url": "https://opencode.ai/zen/go/v1"}
    first = manager.save(config, key="test-key")["id"]
    manager.select(first, "m1")
    manager.answer("你好")
    Providers(store, vault, httpx2.MockTransport(endpoint)).answer("再问")
    other = manager.save(config, key="other-key")["id"]
    manager.answer("另一个供应商", other, "m1")
    assert seen[0].startswith("ses_") and seen[0] == seen[1] != seen[2]


def test_real_windows_vault_lifecycle(store):
    backend = Vault()
    p = Providers(store, backend)
    first, second = str(uuid4()), str(uuid4())
    id = p.save(CONFIG, key=first)["id"]
    try:
        p.select(id, "m1")
        assert backend.get(id) == first
        p.save(CONFIG, id, key=second)
        assert backend.get(id) == second
        p.save(CONFIG, id, key="")
        assert not p.settings()["providers"][0]["has_key"]
        with pytest.raises(UserError, match="密钥"):
            p.answer("问题")
        p.save(CONFIG, id, key=first)
        p.delete(id)
        assert p.settings() == {"default": None, "providers": []}
        assert not backend.get(id)
        assert first.encode() not in store.path.read_bytes()
    finally:
        backend.put(id, "")


def test_import_choices_and_precedence(store, vault, tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path))
    assert "手动" in claude_config()[0]["warning"]
    path = tmp_path / "settings.json"
    env = {
        "ANTHROPIC_API_KEY": "source-secret",
        "ANTHROPIC_DEFAULT_SONNET_MODEL": "fallback",
    }

    def preview(top, expected):
        path.write_text(json.dumps({"model": top, "env": env}), encoding="utf-8")
        values, _ = claude_config()
        assert values["models"] == [{"id": expected, "context_window": 262144}]
        assert "source-secret" not in json.dumps(values)
        return {k: values[k] for k in ("name", "api", "base_url", "models")}

    preview(None, "fallback")
    preview("top", "top")
    env["ANTHROPIC_MODEL"] = "primary"
    config = preview("top", "primary")
    p = Providers(store, vault)
    skipped = p.save(config)["id"]
    copied = p.save(config, copy_key=True)["id"]
    assert vault.get(skipped) is None and vault.get(copied) == "source-secret"
    path.write_text("{}", encoding="utf-8")
    assert claude_config()[0]["warning"]
    assert p.settings()["providers"][1]["models"] == [{"id": "primary", "context_window": 262144}]


def test_streaming_answer_reaches_callback(tmp_path, vault):
    with harness(tmp_path, vault) as (service, provider):
        provider.steps.extend([{"kind": "text", "text": "流式答复"}])
        chunks = []
        assert service.providers.answer("问题", on_text=chunks.append) == "流式答复"
        assert "".join(chunks) == "流式答复"
