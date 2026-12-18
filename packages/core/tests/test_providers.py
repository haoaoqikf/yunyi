import json
from uuid import uuid4

import httpx2
import pytest
from fixtures.fake_provider import FakeProvider
from support import harness
from yunyi_core.errors import UserError
from yunyi_core.providers import Provider, Providers, Vault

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


def test_save_and_activate_is_atomic_and_regular_save_preserves_current(store, vault, monkeypatch):
    with FakeProvider("openai", [{"kind": "text", "text": "OK"}]) as provider:
        manager = Providers(store, vault)
        config = {**CONFIG, "base_url": provider.base_url}
        assert manager.test(config=config, key="sample-key") == {"connected": True}
        assert manager.settings() == {"default": None, "providers": []}
        assert provider.requests[0]["body"]["model"] == "m1"

        with pytest.raises(UserError, match="配置中的模型"):
            manager.save(config, key="sample-key", active_model="not-declared")
        with pytest.raises(UserError, match="密钥"):
            manager.save(config, active_model="m1")
        assert manager.settings() == {"default": None, "providers": []}

        def broken_vault(*_):
            raise OSError("凭据库暂不可写")

        with monkeypatch.context() as patch:
            patch.setattr(vault, "put", broken_vault)
            with pytest.raises(OSError, match="凭据库暂不可写"):
                manager.save(config, key="sample-key", active_model="m1")
        assert manager.settings() == {"default": None, "providers": []}

        first = manager.save(config, key="sample-key", active_model="m1")["id"]
        choice = {"id": first, "model": "m1"}
        assert manager.settings()["default"] == choice
        assert vault.get(first) == "sample-key"
        manager.save({**config, "name": "另外的供应商"}, key="other")
        assert manager.settings()["default"] == choice

        manager.save(config, id=first, active_model="m2")
        assert manager.settings()["default"] == {"id": first, "model": "m2"}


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


def test_streaming_answer_reaches_callback(tmp_path, vault):
    with harness(tmp_path, vault) as (service, provider):
        provider.steps.extend([{"kind": "text", "text": "流式答复"}])
        chunks = []
        assert service.providers.answer("问题", on_text=chunks.append) == "流式答复"
        assert "".join(chunks) == "流式答复"

def test_draft_connection_does_not_save_and_does_not_forward_old_key(store, vault):
    manager = Providers(store, vault)
    with FakeProvider("openai", [{"kind": "text", "text": "OK"}]) as endpoint:
        draft = {**CONFIG, "base_url": endpoint.base_url}
        assert manager.test(config=draft, key="draft-key") == {"connected": True}
        assert manager.settings() == {"providers": [], "default": None}
        assert endpoint.requests[0]["body"]["model"] == "m1"
    pid = manager.save(CONFIG, key="stored-key")["id"]
    with pytest.raises(UserError, match="重新填写"):
        manager.test(id=pid, config=draft)
    with pytest.raises(UserError, match="重新填写"):
        manager.save(draft, id=pid)
    assert vault.get(pid) == "stored-key"


def test_pasted_api_key_is_cleaned_for_draft_and_saved_model(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend([
            {"kind": "text", "text": "OK"},
            {"kind": "text", "text": "OK"},
        ])
        config = {**CONFIG, "base_url": provider.base_url}
        pasted = " \tfixture-pasted-key\r\n"
        before = app.providers.settings()

        assert app.handlers["provider.test"](config=config, key=pasted) == {"connected": True}
        assert app.providers.settings() == before
        saved = app.handlers["provider.save"](config=config, key=pasted, active_model="m1")["id"]
        assert app.handlers["provider.test"]() == {"connected": True}
        assert vault.get(saved) == "fixture-pasted-key"
        for request in provider.requests:
            headers = {name.lower(): value for name, value in request["headers"].items()}
            assert headers["authorization"] == "Bearer fixture-pasted-key"


@pytest.mark.parametrize("via", ["provider.test", "provider.save"])
def test_blank_pasted_key_does_not_activate_or_clear_provider(tmp_path, vault, via):
    with harness(tmp_path, vault) as (app, provider):
        config = {**CONFIG, "base_url": provider.base_url}
        before = app.providers.settings()
        active = before["default"]["id"]
        existing = vault.get(active)

        with pytest.raises(UserError, match="请填写 API 密钥"):
            app.handlers[via](config=config, id=active, key=" \r\n\t ")
        assert not provider.requests
        assert app.providers.settings() == before
        assert vault.get(active) == existing


@pytest.mark.parametrize("port", ["65536", "letters", "0", ""])
def test_invalid_api_port_preserves_active_provider_and_credential(tmp_path, vault, port):
    with harness(tmp_path, vault) as (app, provider):
        before = app.providers.settings()
        active = before["default"]["id"]
        existing = vault.get(active)
        config = {**CONFIG, "models": [{"id": "fake"}], "base_url": f"http://127.0.0.1:{port}/v1"}

        with pytest.raises(UserError, match="API 地址的端口"):
            app.handlers["provider.save"](id=active, config=config, key="fixture-new-key", active_model="fake")
        with pytest.raises(UserError, match="API 地址的端口"):
            app.handlers["provider.test"](id=active, config=config, key="fixture-new-key")
        assert app.providers.settings() == before
        assert vault.get(active) == existing
        assert provider.requests == []


def test_corrected_api_port_can_be_tested_and_saved(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend([{"kind": "text", "text": "OK"}, {"kind": "text", "text": "正常回答"}])
        config = {**CONFIG, "base_url": provider.base_url, "models": [{"id": "m1"}]}
        assert app.handlers["provider.test"](config=config, key="fixture-new-key") == {"connected": True}
        added = app.handlers["provider.save"](config=config, key="fixture-new-key", active_model="m1")
        assert app.providers.settings()["default"] == {"id": added["id"], "model": "m1"}
        received = app.handlers["chat.send"](text="用简短中文回答：连接是否正常？")
        reply = next(row for row in app.handlers["timeline"]()["messages"] if row.get("reply_to") == received["id"])
        assert reply["body"] == "正常回答"
        assert len(provider.requests) == 2



@pytest.mark.parametrize("address", [
    "https://example.test/v1", "http://[::1]/v1", "http://[::1]:12345/v1",
])
def test_optional_api_port_and_loopback_ipv6_remain_valid(address):
    assert Provider.model_validate({**CONFIG, "base_url": address}).base_url == address


def test_settings_cannot_switch_working_default_to_provider_without_key(tmp_path, vault, monkeypatch):
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    with FakeProvider("openai", [{"kind": "text", "text": "原模型可用。"}]) as original, \
         FakeProvider("openai", [{"kind": "text", "text": "新模型已接通。"}]) as spare:
        app = Service(tmp_path, lambda *_: None, vault, defer_polling=True)
        app.discovery.changed = lambda: None
        try:
            save = app.handlers["provider.save"]
            select = app.handlers["provider.select"]
            initial = dict(CONFIG, base_url=original.base_url, models=[{"id": "stable"}])
            draft = dict(CONFIG, name="新供应商", base_url=spare.base_url, models=[{"id": "spare"}])
            active = save(config=initial, key="fixture-one", active_model="stable")["id"]
            candidate = save(config=draft)["id"]

            with pytest.raises(UserError, match="配置 API 密钥"):
                select(id=candidate, model="spare")
            assert app.providers.settings()["default"] == {"id": active, "model": "stable"}
            assert not original.requests and not spare.requests
            before = app.handlers["chat.send"](text="打个招呼")["id"]
            assert len(original.requests) == 1 and not spare.requests

            save(id=candidate, config=draft, key="fixture-two")
            select(id=candidate, model="spare")
            assert app.providers.settings()["default"] == {"id": candidate, "model": "spare"}
            after = app.handlers["chat.send"](text="再次打个招呼")["id"]
            assert len(original.requests) == len(spare.requests) == 1
            with app.store.connect() as db:
                assert [db.execute("SELECT body FROM message WHERE reply_to=?", (item,)).fetchone()[0]
                        for item in (before, after)] == ["原模型可用。", "新模型已接通。"]
        finally:
            app.close()
