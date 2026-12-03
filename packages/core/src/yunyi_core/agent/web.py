"""公开网页工具及本机搜索的网络配置。"""

import logging
import os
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
    try:
        return await WebFetchLocalTool(
            max_content_length=20_000,
            allow_local_urls=False,
            timeout=20,
            max_download_bytes=8 * 1024 * 1024,
        )(url)
    except ModelRetry as exc:
        # 下载失败属于本次工具结果，重复调用不应耗尽 Agent 的重试预算。
        raise ToolFailed(exc.message) from None


def web_capabilities():
    return [
        WebSearch(local=Tool(search_web)),
        WebFetch(local=Tool(web_fetch)),
    ]
