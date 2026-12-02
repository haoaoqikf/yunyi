import json
import os
from pathlib import Path
from threading import RLock
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .errors import UserError
from .context_budget import DEFAULT_CONTEXT_WINDOW
from .storage import save_setting, setting


class ModelConfig(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    id: str = Field(min_length=1, max_length=256)
    context_window: int = Field(default=DEFAULT_CONTEXT_WINDOW, ge=8192, strict=True)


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


def claude_config():
    directory = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
    try:
        data = json.loads((directory / "settings.json").read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        data = None
    env = data.get("env") if isinstance(data, dict) else None
    env = env if isinstance(env, dict) else {}
    candidates = [
        env.get("ANTHROPIC_MODEL"),
        data.get("model") if isinstance(data, dict) else None,
        env.get("ANTHROPIC_DEFAULT_SONNET_MODEL"),
    ]
    model = next(
        (v.strip() for v in candidates if isinstance(v, str) and v.strip()), ""
    )
    key = env.get("ANTHROPIC_API_KEY")
    base = env.get("ANTHROPIC_BASE_URL") or "https://api.anthropic.com"
    try:
        base = Provider.endpoint(base)
    except (TypeError, ValueError, AttributeError):
        base = ""
    warning = "" if model and base else "请手动补全 API 地址或模型。"
    if not isinstance(data, dict):
        warning = "无法读取 Claude Code 配置，请手动录入。"
    return (
        {
            "name": "Claude Code",
            "api": "anthropic",
            "base_url": base,
            "models": [ModelConfig(id=model).model_dump()] if model else [],
            "has_key": isinstance(key, str) and bool(key),
            "warning": warning,
        },
        key if isinstance(key, str) else None,
    )


class Providers:
    def __init__(self, store, vault, transport=None):
        self.store = store
        self.vault = vault
        self.lock = RLock()
        self.transport = transport

    def context_budget(self, db):
        from .context_budget import ContextBudget

        choice = setting(db, "model")
        if not choice:
            return ContextBudget()
        row = self._selected(db, choice["id"], choice["model"])
        model = next(entry for entry in json.loads(row["models"])
                     if entry["id"] == choice["model"])
        return ContextBudget(model["context_window"])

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

    def save(self, config, id=None, key=None, copy_key=False):
        provider = Provider.model_validate(config)
        if copy_key:
            if id or provider.api != "anthropic":
                raise UserError("仅可向新导入的供应商复制密钥。")
            _, key = claude_config()
            if not key:
                raise UserError("来源配置中缺少可复制的密钥。")
        with self.lock, self.store.connect() as db:
            if (
                id
                and not db.execute(
                    "SELECT 1 FROM provider WHERE id=?", (id,)
                ).fetchone()
            ):
                raise UserError("供应商已删除。")
            id = id or str(uuid4())
            before = self.vault.get(id)
            db.execute(
                """INSERT INTO provider VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
                       name=excluded.name, api=excluded.api, base_url=excluded.base_url, models=excluded.models""",
                (
                    id,
                    provider.name,
                    provider.api,
                    provider.base_url,
                    json.dumps(provider.model_dump()["models"]),
                ),
            )
            default = setting(db, "model")
            if (
                default
                and default["id"] == id
                and default["model"] not in {entry.id for entry in provider.models}
            ):
                save_setting(db, "model", None)
            self._commit(db, id, before, key)
            return {"id": id}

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
            save_setting(db, "model", {"id": id, "model": model})
        return {}

    def answer(self, prompt, id=None, model=None, *, on_text=None, usage=None):
        """供连接测试与回归使用的单次问答。正式对话由运行时执行。"""
        from pydantic_ai import Agent

        from .agent import models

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
        built = models.build(
            row["api"], row["base_url"], model, key, id, self.transport
        )
        agent = Agent(built, output_type=str)
        try:
            if on_text is None:
                result = agent.run_sync(prompt)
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
