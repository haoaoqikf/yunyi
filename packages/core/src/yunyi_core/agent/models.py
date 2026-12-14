"""按当前选择构造模型，并保证请求只携带本次选中的凭据。"""

import json
import os
from contextlib import contextmanager
from threading import Lock
from urllib.parse import urlsplit

import httpx2
from pydantic_ai.exceptions import (
    ContentFilterError,
    IncompleteToolCall,
    ModelAPIError,
    OutputTokenLimitExceeded,
    ModelAuthenticationError,
    ModelConnectionError,
    ModelEmptyResponseError,
    ModelHTTPError,
    ModelTimeoutError,
    ModelRequestTimeout,
    UsageLimitExceeded,
    UnexpectedModelBehavior,
)
from pydantic_ai.messages import ModelMessagesTypeAdapter, ModelRequest, ModelResponse, UserPromptPart
from pydantic_ai.models.anthropic import AnthropicModel, AnthropicModelSettings
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.models.wrapper import WrapperModel
from pydantic_ai.usage import RequestUsage
from pydantic_ai.providers.anthropic import AnthropicProvider
from pydantic_ai.providers.openai import OpenAIProvider

from ..context_budget import ContextBudget, DEFAULT_MAX_OUTPUT_TOKENS, estimate_tokens
from ..background_samples import BackgroundSetupError
from ..errors import UserError
from ..storage import setting


def message_bytes(messages):
    return len(ModelMessagesTypeAdapter.dump_json(messages, exclude={"__all__": {"metadata"}}))


def initial_message_bytes(instructions, prompt):
    return message_bytes([ModelRequest(instructions=instructions, parts=[UserPromptPart(prompt)])])


class BudgetedModel(WrapperModel):
    def __init__(self, wrapped, budget):
        super().__init__(wrapped)
        self.budget = budget

    async def count_tokens(self, messages, model_settings, model_request_parameters):
        counted = await self._count(messages, model_settings, model_request_parameters)
        limit = self.budget.input
        if any(isinstance(message, ModelResponse) for message in messages):
            limit += self.budget.tools
        if counted.input_tokens > limit:
            raise UsageLimitExceeded("当前模型请求超过上下文预算。")
        return counted

    async def _count(self, messages, model_settings, model_request_parameters):
        try:
            counted = await super().count_tokens(messages, model_settings, model_request_parameters)
            if counted.input_tokens:
                return counted
        except NotImplementedError:
            pass
        # 包含工具定义与序列化开销，适用于没有计数接口的兼容供应商。
        tools = model_request_parameters.function_tools + model_request_parameters.output_tools
        tool_bytes = sum(estimate_tokens(json.dumps(tool.parameters_json_schema, ensure_ascii=False))
                         + estimate_tokens(tool.name) + estimate_tokens(tool.description or "") + 32
                         for tool in tools)
        return RequestUsage(input_tokens=message_bytes(messages) + tool_bytes)

TIMEOUT = httpx2.Timeout(180, connect=15, write=30, pool=15)
# 供应商 SDK 会自行读取这些环境变量并附加到请求上。构造客户端时临时移除，
# 确保兼容网关只收到本次选中的凭据。
_ENVIRONMENT = (
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_CUSTOM_HEADERS",
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "OPENAI_ORG_ID",
    "OPENAI_PROJECT_ID",
)
_ENV_LOCK = Lock()


@contextmanager
def isolated_environment():
    with _ENV_LOCK:
        saved = {name: os.environ.pop(name) for name in _ENVIRONMENT if name in os.environ}
        try:
            yield
        finally:
            os.environ.update(saved)


def _apply_headers(api, key, provider_id, host):
    async def apply(request):
        # 环境级头即使被 SDK 带上，也不能进入本次请求。
        for name in ("x-api-key", "authorization", "openai-organization", "openai-project"):
            request.headers.pop(name, None)
        if api == "anthropic":
            request.headers["x-api-key"] = key
            if "anthropic-version" not in request.headers:
                request.headers["anthropic-version"] = "2023-06-01"
        else:
            request.headers["authorization"] = "Bearer " + key
        if host == "opencode.ai" and request.url.path.startswith(
            ("/zen/go/", "/inference/go/")
        ):
            # 云仪的连续对话在重启和连接测试后仍使用同一条网关会话。
            request.headers["x-opencode-session"] = "ses_" + provider_id.replace("-", "")
            request.headers["user-agent"] = "yunyi/0.1"

    return apply


def http_client(api, key, provider_id, base_url, transport=None):
    return httpx2.AsyncClient(
        transport=transport,
        timeout=TIMEOUT,
        follow_redirects=False,
        event_hooks={"request": [_apply_headers(api, key, provider_id, urlsplit(base_url).hostname)]},
    )


def build(api, base_url, model, key, provider_id="", transport=None, *,
          max_tokens=DEFAULT_MAX_OUTPUT_TOKENS, visual=False, native_panel=False):
    """构造一次请求使用的模型。调用方在每次请求前重新调用。"""
    with isolated_environment():
        client = http_client(api, key, provider_id, base_url, transport)
        if api == "anthropic":
            provider = AnthropicProvider(
                api_key=key, base_url=base_url, http_client=client
            )
            return AnthropicModel(
                model, provider=provider, settings=AnthropicModelSettings(max_tokens=max_tokens)
            )
        provider = OpenAIProvider(api_key=key, base_url=base_url, http_client=client)
        url = urlsplit(base_url)
        # DeepSeek 在 Go 默认启用思考，推理与 HTML 共用单次输出额度。
        # 仅对明确的视觉讲解使用短生成路径；普通推理和其它网关不变。
        go = url.hostname == "opencode.ai" and url.path.startswith(("/inference/go/", "/zen/go/"))
        extra = {}
        if model.startswith("deepseek-v4") and (go or url.hostname == "api.deepseek.com"):
            if visual or native_panel:
                extra["thinking"] = {"type": "disabled"}
            if native_panel:
                extra["response_format"] = {"type": "json_object"}
        # Go 网关会在每个流式分片重复累计用量总数。按累计值解释，否则逐片相加
        # 会把用量和上下文预算检查一起放大，正常请求也会被误报为窗口不足。
        profile = {"openai_chat_streaming_repeats_usage_totals": True} if go else None
        return OpenAIChatModel(model, provider=provider,
                               settings={"extra_body": extra} if extra else None, profile=profile)


def selected(store, vault, id=None, model=None, *, visual=False, native_panel=False):
    """读取当前选择并构造模型，缺失配置时给出可操作提示。"""
    with store.connect() as db:
        if id is None:
            choice = setting(db, "model")
            if not choice:
                raise UserError("请先在设置中选择默认供应商与模型。")
            id, model = choice["id"], choice["model"]
        row = db.execute("SELECT * FROM provider WHERE id=?", (id,)).fetchone()
        if row is None:
            raise UserError("所选供应商不存在，请重新选择。")
        configuration = next((entry for entry in json.loads(row["models"]) if entry["id"] == model), None)
        if configuration is None:
            raise UserError("所选模型不属于该供应商，请重新选择。")
        key = vault.get(id)
    if not key:
        raise UserError("请在供应商设置中配置 API 密钥。")
    budget = ContextBudget(
        configuration["context_window"], configuration.get("max_output_tokens", DEFAULT_MAX_OUTPUT_TOKENS),
    )
    return BudgetedModel(
        build(row["api"], row["base_url"], model, key, id, visual=visual and not budget.compact,
              native_panel=native_panel and not budget.compact), budget,
    ), budget


def translate(exc):
    """把运行时异常转换成面向用户的提示，不泄露密钥与原始请求。"""
    if isinstance(exc, BackgroundSetupError):
        return exc
    if isinstance(exc, IncompleteToolCall):
        return UserError("模型生成的工具参数被截断。请缩小本次生成范围后重试。")
    if isinstance(exc, OutputTokenLimitExceeded):
        return UserError("模型达到单次输出上限。请缩短要求，或按模型支持的额度调整最大输出后重试。")
    if isinstance(exc, ContentFilterError):
        return UserError("供应商的内容过滤中断了回复。")
    if isinstance(exc, ModelAuthenticationError):
        return UserError("供应商拒绝认证，请检查密钥及模型权限。")
    if isinstance(exc, ModelHTTPError):
        if exc.status_code in (401, 403):
            return UserError("供应商拒绝认证，请检查密钥及模型权限。")
        return UserError(f"供应商返回 HTTP {exc.status_code}，请检查地址和模型。")
    if isinstance(exc, (ModelTimeoutError, ModelRequestTimeout)):
        return UserError("等待模型回答超时，请重试。")
    if isinstance(exc, ModelEmptyResponseError):
        return UserError("供应商未返回文字，请检查模型配置。")
    if isinstance(exc, ModelConnectionError):
        return UserError("无法连接供应商，请检查网络与 API 地址。")
    if isinstance(exc, UnexpectedModelBehavior) and "create_web_artifact" in str(exc):
        return UserError("模型没有完整生成网页参数。请重试，或让它先生成更简单的一张示意图。")
    if isinstance(exc, ModelAPIError):
        return UserError("供应商返回无法处理的响应，请检查地址和模型。")
    return None
