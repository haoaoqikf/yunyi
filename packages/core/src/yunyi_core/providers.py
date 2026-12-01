import json
import os
from pathlib import Path
from threading import RLock
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .errors import UserError
from .replies import unpack_reply
from .storage import save_setting, setting


def _complete_text(api, response):
    if api == "anthropic":
        blocks = (part["text"] for part in response.get("content", []) if part["type"] == "text")
        return "\n\n".join(blocks), response.get("stop_reason") == "max_tokens"
    choices = response.get("choices") or []
    if not choices:
        return "", False
    return choices[0]["message"].get("content"), choices[0].get("finish_reason") == "length"


def _stream_text(api, stream, on_text):
    # 个别兼容服务忽略 stream 并返回普通 JSON。使用同一个请求的结果，不再发一次问题。
    if "application/json" in stream.response.headers.get("content-type", "").lower():
        stream.response.read()
        return _complete_text(api, stream.response.json())

    pieces = []
    finished = truncated = had_text_block = False
    for event in stream:
        chunk = None
        if api == "openai":
            for choice in event.choices:
                if choice.index == 0:
                    chunk = choice.delta.content if choice.delta is not None else None
                    if choice.finish_reason:
                        finished = True
                        truncated = choice.finish_reason == "length"
                    break
        elif event.type == "content_block_start" and event.content_block.type == "text":
            # 保留不同文本块之间的边界，thinking 和工具参数不会进入界面或对话正文。
            chunk = ("\n\n" if had_text_block else "") + event.content_block.text
            had_text_block = True
        elif event.type == "content_block_delta" and event.delta.type == "text_delta":
            chunk = event.delta.text
        elif event.type == "message_delta":
            truncated = event.delta.stop_reason == "max_tokens"
        elif event.type == "message_stop":
            finished = True
        if chunk:
            pieces.append(chunk)
            on_text(chunk)
    if not finished:
        raise UserError("模型回答在生成途中断开，请在原问题上重试。")
    return "".join(pieces), truncated


class Provider(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    api: Literal["anthropic", "openai"]
    base_url: str
    models: list[str] = Field(min_length=1, max_length=100)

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
        if any(not value or len(value) > 256 for value in values):
            raise ValueError("模型标识不能为空且最多为 256 字符")
        return list(dict.fromkeys(values))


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
            "models": [model] if model else [],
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
                    json.dumps(provider.models),
                ),
            )
            default = setting(db, "model")
            if (
                default
                and default["id"] == id
                and default["model"] not in provider.models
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
        if not row or model not in json.loads(row["models"]):
            raise UserError("请选择已配置的供应商和模型。")
        return row

    def select(self, id, model):
        with self.lock, self.store.connect() as db:
            self._selected(db, id, model)
            save_setting(db, "model", {"id": id, "model": model})
        return {}

    def stream_answer(self, prompt, on_text):
        return self.answer(prompt, on_text=on_text)

    def answer(self, prompt, id=None, model=None, *, on_text=None):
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
        if row["api"] == "anthropic":
            import anthropic as sdk
        else:
            import openai as sdk

        options = dict(api_key=key, base_url=row["base_url"], max_retries=0)
        messages = [{"role": "user", "content": prompt}]

        def selected_headers(request):
            # 两家 SDK 都支持环境级默认头。兼容网关只接收本次选中的凭据。
            headers = {
                "Host": request.url.netloc.decode("ascii"),
                "Content-Type": "application/json",
                "Accept": "text/event-stream" if on_text is not None else "application/json",
                "Content-Length": str(len(request.content)),
            }
            if row["api"] == "anthropic":
                headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
            else:
                headers["Authorization"] = "Bearer " + key
            if request.url.host == "opencode.ai" and request.url.path.startswith(
                ("/zen/go/", "/inference/go/")
            ):
                # 云仪的连续对话在重启和连接测试后仍使用同一条网关会话。
                headers["x-opencode-session"] = "ses_" + id.replace("-", "")
            request.headers.clear()
            request.headers.update(headers)

        try:
            with httpx.Client(
                transport=self.transport,
                # 复杂的课堂答复可能在生成完整正文和图表后才返回第一个字节。
                timeout=httpx.Timeout(180, connect=15, write=30, pool=15),
                follow_redirects=False,
                event_hooks={"request": [selected_headers]},
            ) as http:
                params = {"model": model, "messages": messages}
                if row["api"] == "anthropic":
                    client = sdk.Anthropic(http_client=http, **options)
                    create = client.messages.create
                    params["max_tokens"] = 4096
                else:
                    client = sdk.OpenAI(http_client=http, **options)
                    create = client.chat.completions.create
                if on_text is None:
                    result, truncated = _complete_text(row["api"], create(**params).model_dump())
                else:
                    with create(**params, stream=True) as stream:
                        result, truncated = _stream_text(row["api"], stream, on_text)
        except sdk.APIStatusError as exc:
            if exc.status_code in (401, 403):
                raise UserError("供应商拒绝认证，请检查密钥及模型权限。") from None
            raise UserError(
                f"供应商返回 HTTP {exc.status_code}，请检查地址和模型。"
            ) from None
        except (sdk.APITimeoutError, httpx.TimeoutException) as exc:
            if isinstance(exc, httpx.ReadTimeout) or isinstance(exc.__cause__, httpx.ReadTimeout):
                raise UserError("等待模型回答超时，请重试。") from None
            raise UserError("连接供应商或发送请求超时，请重试。") from None
        except (sdk.APIError, httpx.HTTPError):
            raise UserError("无法连接供应商，请检查网络与 API 地址。") from None
        if not isinstance(result, str) or not result.strip():
            raise UserError("供应商未返回文字，请检查模型配置。")
        if truncated and result.lstrip().startswith(("{", "```json")):
            try:
                summary, parts = unpack_reply(result)
            except UserError:
                pass
            else:
                if parts or summary != result:
                    return result
            raise UserError("模型的结构化回答超过输出长度。可重试或要求精简每项内容。")
        return result
