import json
from uuid import uuid4

import httpx
import pytest
from yunyi_core.errors import UserError
from yunyi_core.providers import Providers, Vault, claude_config

CONFIG = {
    "name": "兼容网关",
    "api": "openai",
    "base_url": "https://unit.example/v1",
    "models": ["m1", "m2"],
}


@pytest.mark.parametrize("api", ["anthropic", "openai"])
def test_protocols_and_auth_errors(store, vault, api, caplog, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_CUSTOM_HEADERS", "X-Foreign: unrelated-secret")
    monkeypatch.setenv("OPENAI_ORG_ID", "unrelated-org")
    rejected = False

    def endpoint(req):
        assert (
            "x-foreign" not in req.headers and "openai-organization" not in req.headers
        )
        assert req.url.path == (
            "/v1/messages" if api == "anthropic" else "/v1/chat/completions"
        )
        assert "x-opencode-session" not in req.headers
        assert json.loads(req.content)["model"] == "m2"
        assert (
            req.headers.get("x-api-key") == "sample-key"
            if api == "anthropic"
            else req.headers["authorization"] == "Bearer sample-key"
        )
        if rejected:
            return httpx.Response(401, json={"error": {"message": "sample-key"}})
        if api == "anthropic":
            body = {
                "type": "message",
                "id": "m",
                "model": "m2",
                "role": "assistant",
                "content": [{"type": "text", "text": "好"}],
                "stop_reason": "end_turn",
                "usage": {"input_tokens": 2, "output_tokens": 1},
            }
        else:
            body = {
                "id": "r",
                "model": "m2",
                "object": "chat.completion",
                "created": 0,
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": "好"},
                        "finish_reason": "stop",
                    }
                ],
            }
        return httpx.Response(200, json=body)

    p = Providers(store, vault, httpx.MockTransport(endpoint))
    id = p.save(
        {
            **CONFIG,
            "api": api,
            "base_url": "https://unit.example"
            if api == "anthropic"
            else CONFIG["base_url"],
        },
        key="sample-key",
    )["id"]
    p.select(id, "m2")
    assert p.answer("问题") == "好"
    rejected = True
    with pytest.raises(UserError, match="认证") as exc:
        p.answer("问题")
    assert "sample-key" not in str(exc.value) + caplog.text + json.dumps(p.settings())
    assert b"sample-key" not in store.path.read_bytes()


@pytest.mark.parametrize("api", ["anthropic", "openai"])
@pytest.mark.parametrize("error, hint", [(httpx.ReadTimeout, "等待模型回答"), (httpx.ConnectTimeout, "连接供应商")])
def test_model_wait_and_transport_timeout_messages(store, vault, api, error, hint):
    def endpoint(req):
        limits = req.extensions["timeout"]
        assert limits["read"] == 180 and limits["connect"] == 15
        raise error("sample-key", request=req)

    manager = Providers(store, vault, httpx.MockTransport(endpoint))
    pid = manager.save({**CONFIG, "api": api}, key="sample-key")["id"]
    with pytest.raises(UserError, match=hint) as exc:
        manager.answer("问题", pid, "m1")
    assert "sample-key" not in str(exc.value)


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
        assert values["models"] == [expected]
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
    assert p.settings()["providers"][1]["models"] == ["primary"]


def test_go_session_is_stable_per_provider(store, vault):
    seen = []
    def endpoint(req):
        seen.append(req.headers["x-opencode-session"])
        return httpx.Response(200, json={
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "好"}}]
        })

    transport = httpx.MockTransport(endpoint)
    manager = Providers(store, vault, transport)
    config = {**CONFIG, "base_url": "https://opencode.ai/zen/go/v1"}
    first = manager.save(config, key="test-key")["id"]
    manager.select(first, "m1")
    manager.answer("你好")
    Providers(store, vault, transport).answer("再问")
    other = manager.save(config, key="other-key")["id"]
    manager.answer("另一个供应商", other, "m1")
    assert seen[0].startswith("ses_") and seen[0] == seen[1] != seen[2]


@pytest.mark.parametrize("api", ["anthropic", "openai"])
def test_truncated_component_response_is_retryable(store, vault, api):
    def endpoint(req):
        fragment = '{"components":[{"type":"steps","title":"未完'
        if api == "anthropic":
            assert json.loads(req.content)["max_tokens"] >= 4096
            payload = {"id": "r", "type": "message", "role": "assistant", "model": "m1",
                       "stop_reason": "max_tokens", "content": [{"type": "text", "text": fragment}],
                       "usage": {"input_tokens": 10, "output_tokens": 4096}}
        else:
            payload = {"choices": [{"index": 0, "message": {"role": "assistant", "content": fragment},
                                    "finish_reason": "length"}]}
        return httpx.Response(200, json=payload)

    manager = Providers(store, vault, httpx.MockTransport(endpoint))
    provider = manager.save({**CONFIG, "api": api}, key="test-key")
    with pytest.raises(UserError, match="输出长度"):
        manager.answer("问题", provider["id"], "m1")


def test_anthropic_distinct_text_blocks_keep_protocol_boundary(store, vault):
    from yunyi_core.replies import parse_reply

    def endpoint(req):
        return httpx.Response(200, json={
            "id": "r", "type": "message", "role": "assistant", "model": "m1",
            "stop_reason": "end_turn", "usage": {"input_tokens": 10, "output_tokens": 20},
            "content": [
                {"type": "text", "text": "桂雨-9B463A"},
                {"type": "text", "text": '{"body":"桂雨-9B463A","components":[],"memory_sources":[337]}'},
            ],
        })

    manager = Providers(store, vault, httpx.MockTransport(endpoint))
    provider = manager.save({**CONFIG, "api": "anthropic"}, key="test-key")
    assert parse_reply(manager.answer("哪一个？", provider["id"], "m1")) == ("桂雨-9B463A", [], [337])
