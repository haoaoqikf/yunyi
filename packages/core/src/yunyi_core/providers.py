import asyncio
import json
from threading import RLock
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .errors import UserError
from .context_budget import ContextBudget, DEFAULT_CONTEXT_WINDOW
from .storage import save_setting, setting


class ModelConfig(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    id: str = Field(min_length=1, max_length=256)
    context_window: int = Field(default=DEFAULT_CONTEXT_WINDOW, ge=8192, strict=True)
    max_output_tokens: int | None = Field(default=None, ge=1, strict=True)
    image_input: Literal["supported", "unsupported", "unknown"] = "unknown"


class Provider(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    api: Literal["anthropic", "openai"]
    base_url: str
    models: list[ModelConfig] = Field(min_length=1, max_length=100)

    @field_validator("base_url")
    @classmethod
    def endpoint(cls, value):
        parts = urlsplit(value)
        if (
            not parts.hostname
            or parts.username
            or parts.password
            or parts.query
            or parts.fragment
            or (
                parts.scheme != "https"
                and not (
                    parts.scheme == "http"
                    and parts.hostname in {"localhost", "127.0.0.1", "::1"}
                )
            )
        ):
            raise ValueError("请输入 HTTPS 地址或本机 HTTP 地址")
        try:
            port = parts.port
        except ValueError:
            raise UserError("API 地址的端口必须是 1 到 65535 的整数，或省略端口。") from None
        if port == 0 or parts.netloc.endswith(":"):
            raise UserError("API 地址的端口必须是 1 到 65535 的整数，或省略端口。")
        return value.rstrip("/")

    @field_validator("models")
    @classmethod
    def unique_models(cls, values):
        if len({value.id for value in values}) != len(values):
            raise ValueError("模型标识不能重复")
        return values


class Vault:
    def __init__(self, namespace="yunyi"):
        from keyring.backends.Windows import WinVaultKeyring

        self.backend = WinVaultKeyring()
        self.namespace = namespace

    def get(self, key):
        return self.backend.get_password(self.namespace + "/" + key, "token")

    def put(self, key, value):
        if value:
            self.backend.set_password(self.namespace + "/" + key, "token", value)
        elif self.get(key) is not None:
            self.backend.delete_password(self.namespace + "/" + key, "token")


def _normalize_key(value):
    # None 保留现有密钥，显式空串才表示移除；纯空白不是移除指令。
    if value is None or value == "":
        return value
    if not isinstance(value, str) or not (key := value.strip()):
        raise UserError("请填写 API 密钥。")
    return key


class Providers:
    def __init__(self, store, vault, transport=None):
        self.store = store
        self.vault = vault
        self.lock = RLock()
        self.transport = transport

    def context_budget(self, db):
        choice = setting(db, "model")
        if not choice:
            return ContextBudget()
        row = self._selected(db, choice["id"], choice["model"])
        model = next(entry for entry in json.loads(row["models"])
                     if entry["id"] == choice["model"])
        return ContextBudget(model["context_window"], model.get("max_output_tokens"))

    def image_capability(self):
        """当前模型是否接收图片输入；配置缺失时留给请求阶段报告。"""
        try:
            with self.lock, self.store.connect() as db:
                choice = setting(db, "model")
                if not choice:
                    return "unknown"
                row = self._selected(db, choice["id"], choice["model"])
                model = next(entry for entry in json.loads(row["models"])
                             if entry["id"] == choice["model"])
                return model.get("image_input", "unknown")
        except (UserError, StopIteration, ValueError):
            return "unknown"

    def settings(self):
        with self.lock, self.store.connect() as db:
            return {
                "providers": [
                    {
                        **dict(row),
                        "models": json.loads(row["models"]),
                        "has_key": bool(self.vault.get(row["id"])),
                    }
                    for row in db.execute("SELECT * FROM provider ORDER BY rowid")
                ],
                "default": setting(db, "model"),
            }

    def save(self, config, id=None, key=None, active_model=None):
        provider = Provider.model_validate(config)
        key = _normalize_key(key)
        model_ids = {entry.id for entry in provider.models}
        if active_model is not None and (not isinstance(active_model, str) or active_model not in model_ids):
            raise UserError("请选择供应商配置中的模型。")
        with self.lock, self.store.connect() as db:
            if (
                id
                and not db.execute(
                    "SELECT 1 FROM provider WHERE id=?", (id,)
                ).fetchone()
            ):
                raise UserError("供应商已删除。")
            id = id or str(uuid4())
            before = self._existing_key(db, id, provider, key)
            if active_model is not None and not (before if key is None else key):
                raise UserError("请填写 API 密钥。")
            db.execute(
                """INSERT INTO provider VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
                       name=excluded.name, api=excluded.api, base_url=excluded.base_url, models=excluded.models""",
                (
                    id,
                    provider.name,
                    provider.api,
                    provider.base_url,
                    json.dumps(provider.model_dump(exclude_none=True)["models"]),
                ),
            )
            default = setting(db, "model")
            if active_model is not None:
                save_setting(db, "model", {"id": id, "model": active_model})
            elif (
                default
                and default["id"] == id
                and default["model"] not in model_ids
            ):
                save_setting(db, "model", None)
            self._commit(db, id, before, key)
            return {"id": id}

    def _existing_key(self, db, id, provider, replacement):
        key = self.vault.get(id)
        if key and replacement is None:
            row = db.execute("SELECT api, base_url FROM provider WHERE id=?", (id,)).fetchone()
            if row and (row["api"], row["base_url"]) != (provider.api, provider.base_url):
                raise UserError("修改接口或地址后，请重新填写或移除 API 密钥。")
        return key

    def _commit(self, db, id, before, value):
        if value is None:
            return
        self.vault.put(id, value)
        try:
            db.commit()
        except Exception:
            self.vault.put(id, before)
            raise

    def delete(self, id):
        with self.lock, self.store.connect() as db:
            if not db.execute("DELETE FROM provider WHERE id=?", (id,)).rowcount:
                raise UserError("供应商已删除。")
            default = setting(db, "model")
            if default and default["id"] == id:
                save_setting(db, "model", None)
            self._commit(db, id, self.vault.get(id), "")
        return {}

    def _selected(self, db, id, model):
        row = db.execute("SELECT * FROM provider WHERE id=?", (id,)).fetchone()
        if not row or model not in {entry["id"] for entry in json.loads(row["models"])}:
            raise UserError("请选择已配置的供应商和模型。")
        return row

    def select(self, id, model):
        with self.lock, self.store.connect() as db:
            self._selected(db, id, model)
            if not self.vault.get(id):
                raise UserError("请先在该供应商的设置中配置 API 密钥，再切换默认模型。")
            save_setting(db, "model", {"id": id, "model": model})
        return {}

    def answer(self, prompt, id=None, model=None, *, on_text=None, usage=None):
        """供连接测试与回归使用的单次问答。正式对话由运行时执行。"""
        with self.lock, self.store.connect() as db:
            if id is None:
                choice = setting(db, "model")
                if not choice:
                    raise UserError("请先在设置中选择默认供应商与模型。")
                id, model = choice["id"], choice["model"]
            row = self._selected(db, id, model)
            key = self.vault.get(id)
            if not key:
                raise UserError("请在供应商设置中配置 API 密钥。")
        return self._answer(prompt, row, model, key, id, on_text, usage)

    def answer_navigation(self, prompt):
        """The layout/target selector is a short model call with no tools."""
        with self.lock, self.store.connect() as db:
            choice = setting(db, "model")
            if not choice:
                raise UserError("尚未选择模型，可以直接选择已有内容。")
            id, model = choice["id"], choice["model"]
            row = self._selected(db, id, model)
            key = self.vault.get(id)
        if not key:
            raise UserError("尚未设置模型凭据，可以直接选择已有内容。")
        return self._answer(prompt, row, model, key, id, None, None, output_limit=256, deadline=16)

    def answer_background_repair(self, prompt):
        """No tools, bounded model call with fixed diagnostic metadata only."""
        with self.lock, self.store.connect() as db:
            choice = setting(db, "model")
            if not choice:
                raise UserError("尚未选择自动修复所需的模型。")
            id, model = choice["id"], choice["model"]
            row = self._selected(db, id, model)
            key = self.vault.get(id)
        if not key:
            raise UserError("尚未设置模型凭据。")
        return self._answer(prompt, row, model, key, id, None, None, output_limit=192, deadline=35)

    def answer_discovery(self, prompt, focus, current, *, intent=False):
        from .discovery_value import provider_revision

        id, model = focus.model
        with self.lock, self.store.connect() as db:
            row = self._selected(db, id, model)
            if provider_revision(row) != focus.provider_revision or not current():
                raise UserError("发现任务或模型已变化。")
            key = self.vault.get(id)
        if not key or not current():
            raise UserError("发现任务或模型已变化。")
        return self._answer(prompt, row, model, key, id, None, None,
                            output_limit=1200 if intent else None, deadline=35 if intent else None)

    def explore_discovery(self, focus, public_items, current):
        import asyncio

        from .agent import models
        from .discovery_explore import ExplorationFailed, explore
        from .discovery_value import provider_revision

        id, model = focus.model
        with self.lock, self.store.connect() as db:
            row = self._selected(db, id, model)
            if provider_revision(row) != focus.provider_revision:
                return []
            key = self.vault.get(id)
        if not current():
            return []
        if not key:
            raise ExplorationFailed("missing-credential")
        config = next(entry for entry in json.loads(row["models"]) if entry["id"] == model)
        limit = min(1600, config.get("max_output_tokens") or 1600)
        try:
            built = models.build(row["api"], row["base_url"], model, key, id, self.transport,
                                 max_tokens=limit)
            return asyncio.run(explore(built, focus, public_items, current, output_limit=limit))
        except ExplorationFailed:
            raise
        except Exception:  # 不透传供应商响应或凭据；故障不能写成查无结果。
            raise ExplorationFailed("provider") from None

    def test(self, id=None, model=None, config=None, key=None):
        if config is None:
            self.answer("请回复 OK。", id, model)
        else:
            provider = Provider.model_validate(config)
            key = _normalize_key(key)
            if key is None and id:
                with self.lock:
                    with self.store.connect() as db:
                        key = self._existing_key(db, id, provider, key)
            if not key:
                raise UserError("请填写 API 密钥。")
            self._answer("请回复 OK。", provider.model_dump(), provider.models[0].id, key,
                         id or str(uuid4()), None, None)
        return {"connected": True}

    def _answer(self, prompt, row, model, key, id, on_text, usage, *, output_limit=None, deadline=None):
        from pydantic_ai import Agent

        from .agent import models

        configurations = row["models"]
        if isinstance(configurations, str):
            configurations = json.loads(configurations)
        configuration = next(entry for entry in configurations if entry["id"] == model)
        budget = ContextBudget(
            configuration["context_window"], configuration.get("max_output_tokens"),
        )
        try:
            output = budget.max_output_tokens
            if output_limit is not None:
                output = min(output or output_limit, output_limit)
            built = models.build(row["api"], row["base_url"], model, key, id, self.transport, max_tokens=output)
            agent = Agent(built, output_type=str, model_settings={"max_tokens": output} if output is not None else None)
            if on_text is None:
                result = (asyncio.run(asyncio.wait_for(agent.run(prompt), deadline))
                          if deadline else agent.run_sync(prompt))
                if usage is not None:
                    usage.update(input_tokens=result.usage.input_tokens,
                                 output_tokens=result.usage.output_tokens)
                return result.output
            return self._stream(agent, prompt, on_text)
        except Exception as exc:  # noqa: BLE001
            raise models.translate(exc) or UserError(
                "供应商未返回文字，请检查模型配置。"
            ) from None

    @staticmethod
    def _stream(agent, prompt, on_text):
        import asyncio

        from pydantic_ai.messages import (
            PartDeltaEvent,
            PartStartEvent,
            TextPart,
            TextPartDelta,
        )

        async def run():
            pieces = []
            async with agent.run_stream_events(prompt) as events:
                async for event in events:
                    if isinstance(event, PartStartEvent) and isinstance(event.part, TextPart):
                        if event.part.content:
                            pieces.append(event.part.content)
                            on_text(event.part.content)
                    elif isinstance(event, PartDeltaEvent) and isinstance(
                        event.delta, TextPartDelta
                    ):
                        if event.delta.content_delta:
                            pieces.append(event.delta.content_delta)
                            on_text(event.delta.content_delta)
            return "".join(pieces)

        return asyncio.run(run())
