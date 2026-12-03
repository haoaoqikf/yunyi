import asyncio

import pytest
from ddgs.exceptions import DDGSException
from pydantic_ai.exceptions import ToolFailed

from yunyi_core.agent import web


def test_search_tries_next_backend_after_failure(monkeypatch):
    attempts = []
    result = [{"title": "Example", "href": "https://example.com/", "body": "Example"}]

    class Search:
        def text(self, query, *, backend, max_results):
            attempts.append((query, backend, max_results))
            if backend == "google":
                raise DDGSException("unavailable")
            return result

    monkeypatch.setattr(web, "DDGS", lambda **kwargs: Search())
    assert asyncio.run(web.search_web("example")) == result
    assert attempts == [("example", "google", 5), ("example", "yahoo", 5)]


def test_fetch_rejects_private_address_as_a_tool_result():
    with pytest.raises(ToolFailed, match=r"127\.0\.0\.1"):
        asyncio.run(web.web_fetch("http://127.0.0.1/"))
