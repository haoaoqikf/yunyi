"""公开网页工具及本机搜索的网络配置。"""

import logging
import os
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from functools import partial
from urllib.request import getproxies

from anyio.to_thread import run_sync
from ddgs import DDGS
from ddgs.exceptions import DDGSException
from pydantic_ai.capabilities import WebFetch, WebSearch
from pydantic_ai.common_tools.web_fetch import WebFetchLocalTool, WebFetchResult
from pydantic_ai.exceptions import ModelRetry, ToolFailed
from pydantic_ai.messages import BinaryContent
from pydantic_ai.tools import Tool


class PublicFetchFailed(ToolFailed):
    """保留公开读取的失败类别，不把异常文字或 URL 交给探索模型。"""

    def __init__(self, message, reason="unavailable", retry_after=0):
        super().__init__(message)
        self.reason, self.retry_after = reason, retry_after


def public_fetch_failure(exc, message="公开来源读取失败。"):
    response = getattr(exc, "response", None)
    status = getattr(response, "status_code", None)
    if status == 429:
        retry_after = 0
        delay = response.headers.get("Retry-After", "")
        try:
            retry_after = int(delay) if delay.isdecimal() else int(
                (parsedate_to_datetime(delay).astimezone(timezone.utc) - datetime.now(timezone.utc)).total_seconds()
            )
        except (ValueError, OverflowError, TypeError):
            pass
        return PublicFetchFailed(message, "rate-limited", max(0, min(retry_after, 604800)))
    if status in (401, 403, 451):
        return PublicFetchFailed(message, "denied")
    if isinstance(exc, TimeoutError) or type(exc).__name__ in (
        "TimeoutException", "ConnectTimeout", "ReadTimeout", "WriteTimeout", "PoolTimeout",
    ):
        return PublicFetchFailed(message, "timeout")
    return PublicFetchFailed(message)


async def search_web(query: str) -> list[dict[str, str]]:
    """搜索公开网页，返回标题、网址和摘要。"""
    # DDGS 读取专用代理环境变量，云仪也沿用本机 HTTPS 代理配置。
    proxy = os.environ.get("DDGS_PROXY") or getproxies().get("https")
    search = DDGS(proxy=proxy, timeout=12)
    for backend in ("google", "yahoo"):
        try:
            return await run_sync(
                partial(search.text, query, backend=backend, max_results=5),
                abandon_on_cancel=True,
            )
        except DDGSException as exc:
            logging.getLogger(__name__).warning(
                "网页搜索后端 %s 未返回结果 (%s)", backend, type(exc).__name__,
            )
    raise ToolFailed("网页搜索失败，搜索服务未返回结果。")


async def web_fetch(url: str) -> WebFetchResult | BinaryContent:
    """读取指定的公开网页并返回页面内容和来源。"""
    # A supported official structured read has a fixed destination and strict
    # observation validation. All other URLs still use the DNS/SSRF-safe reader.
    from ..discovery_datasets import read_public_indicator

    structured = await read_public_indicator(url)
    if structured is not None:
        return structured
    try:
        return await WebFetchLocalTool(
            max_content_length=20_000,
            allow_local_urls=False,
            timeout=20,
            max_download_bytes=8 * 1024 * 1024,
        )(url)
    except ModelRetry as exc:
        # 下载失败属于本次工具结果，重复调用不应耗尽 Agent 的重试预算。
        raise public_fetch_failure(exc.__cause__, exc.message) from None


def web_capabilities(on_verified_series=None):
    async def fetch(url: str) -> WebFetchResult | BinaryContent:
        """读取指定的公开网页并返回页面内容和来源。"""
        result = await web_fetch(url)
        if on_verified_series and isinstance(result, dict):
            # This label is attached by the registered adapter, not the
            # fetched document or the language model.
            from ..discovery_datasets import world_bank_observations_request

            if (result.get("url") == url and result.get("title") == "世界银行公开原始观测"
                    and world_bank_observations_request(url)):
                on_verified_series(result)
        return result

    return [
        WebSearch(local=Tool(search_web)),
        WebFetch(local=Tool(fetch, name="web_fetch") if on_verified_series else Tool(web_fetch)),
    ]
