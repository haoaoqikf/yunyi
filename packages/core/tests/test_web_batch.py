import asyncio
import json

import pytest
from pydantic_ai import Agent
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart, ToolReturnPart, UserPromptPart
from pydantic_ai.models.function import FunctionModel

from yunyi_core.agent import web, web_batch
from yunyi_core.discovery_explore import ExplorationFailed, explore
from yunyi_core.discovery_value import Focus


async def through_agent(name, args):
    def respond(history, _):
        if any(isinstance(p, ToolReturnPart) for p in history[-1].parts):
            return ModelResponse(parts=[TextPart("done")])
        return ModelResponse(parts=[ToolCallPart(name, args, "batch")])
    result = await Agent(FunctionModel(respond), capabilities=web.web_capabilities()).run("联网核对")
    return next(part.content for msg in result.all_messages() for part in msg.parts
                if isinstance(part, ToolReturnPart) and part.tool_name == name)


def test_foreground_batch_search_overlaps_and_deduplicates(monkeypatch):
    async def scenario():
        entered = set()
        all_started = asyncio.Event()

        async def search(query):
            entered.add(query)
            if len(entered) == 3:
                all_started.set()
            await asyncio.wait_for(all_started.wait(), timeout=1)
            return [{"href": "https://example.com/report#section", "title": "shared", "body": "search only"},
                    {"href": "https://example.org/" + query, "title": query}]

        monkeypatch.setattr(web, "search_web", search)
        rows = await through_agent("search_web_batch", {"queries": ["GDP", "IMF", "OECD"]})
        assert entered == {"GDP", "IMF", "OECD"}
        assert [len(row["results"]) for row in rows] == [2, 1, 1]
        assert rows[0]["results"][0] == {"url": "https://example.com/report", "title": "shared", "snippet": "search only"}

    asyncio.run(scenario())


def test_foreground_first_source_released_without_slow_site_and_excludes_duplicate_host(monkeypatch):
    async def scenario():
        entered = set()
        stopped = asyncio.Event()
        slow = "https://slow.example.org/page"
        good = "https://good.example.org/page"
        denied = "https://blocked.example.org/page"

        async def fetch(url):
            entered.add(url)
            if url == slow:
                try:
                    await asyncio.Event().wait()
                finally:
                    stopped.set()
            if url == denied:
                raise web.PublicFetchFailed("403", "denied")
            return {"url": good, "title": "Evidence", "content": "Verified body"}

        monkeypatch.setattr(web, "web_fetch", fetch)
        rows = await asyncio.wait_for(through_agent("read_web_batch", {
            "urls": [slow, good, denied, "https://www.blocked.example.org/alt"],
        }), timeout=2)
        assert entered == {slow, good, denied}
        assert stopped.is_set()
        assert [row["status"] for row in rows] == ["deferred", "read", "denied", "same-host-deferred"]
        assert rows[1]["content"] == "Verified body"
        assert all("content" not in row for row in rows if row["status"] != "read")

    asyncio.run(scenario())


def test_foreground_waits_for_two_requested_sources_and_marks_missing(monkeypatch):
    monkeypatch.setattr(web, "READ_DEADLINE", 0.06)
    async def fetch(url):
        if "unreachable" in url:
            await asyncio.Event().wait()
        return {"url": url, "content": "Verified body"}
    monkeypatch.setattr(web, "web_fetch", fetch)
    rows = asyncio.run(through_agent("read_web_batch", {
        "urls": ["https://example.com/", "https://unreachable.example.org/"], "minimum": 2,
    }))
    assert [row["status"] for row in rows] == ["read", "timeout"]


def test_cancel_leaves_no_batch_tasks_or_late_results():
    async def scenario():
        waiting, cancelled = set(), set()
        ready = asyncio.Event()

        async def work(value):
            waiting.add(value)
            if len(waiting) == 4:
                ready.set()
            try:
                await asyncio.Event().wait()
            finally:
                cancelled.add(value)

        task = asyncio.create_task(web_batch.collect_batch(range(4), work, deadline=10, usable=bool, phase="test"))
        await asyncio.wait_for(ready.wait(), 1)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert cancelled == set(range(4))

    asyncio.run(scenario())


FOCUS = Focus("", "比较公开 GDP 统计；内部代号不能外发", (1,), ("test", "test"), "r1")
PROOF = "Published evidence explains the GDP measurement and its limitations for historical comparisons."


@pytest.mark.parametrize("response,expected", [
    ('{"1":"ALLOW","3":"BLOCK"}', {"OECD GDP"}),
    ('{"1":"ALLOW","3":"ALLOW"}', {"OECD GDP", "IMF GDP"}),
    ('{"1":"ALLOW"}', set()),
    ('{"1":"BLOCK","1":"ALLOW","3":"ALLOW"}', set()),
    ('ALLOW', set()),
])
def test_discovery_batch_review_once_and_fail_closed(response, expected):
    async def scenario():
        calls, reviews, entries = [], [], []
        all_started = asyncio.Event()

        def respond(history, _):
            request = json.loads(next(p.content for msg in history for p in msg.parts if isinstance(p, UserPromptPart)))
            if "public_query_review" in request:
                reviews.append(request["public_query_review"])
                return ModelResponse(parts=[TextPart(response)])
            parts = [p for msg in history for p in msg.parts if isinstance(p, ToolReturnPart)]
            if not parts:
                return ModelResponse(parts=[ToolCallPart("search_public_web", {"queries": [
                    "OECD GDP", "person@example.com", "IMF GDP",
                ]}, "search")])
            if len(parts) == 1 and parts[0].content["results"]:
                entries.extend(parts[0].content["queries"])
                return ModelResponse(parts=[ToolCallPart("read_public_source", {"id": "web-1"}, "read")])
            return ModelResponse(parts=[TextPart(json.dumps([{
                "id": "web-1", "evidence": PROOF, "next_step": "继续核对指标的公开统计口径",
            }] if len(parts) == 2 else []))])

        async def search(value):
            calls.append(value)
            if len(calls) == 2:
                all_started.set()
            if len(expected) == 2:
                await asyncio.wait_for(all_started.wait(), timeout=1)
            return [{"href": "https://example.org/published", "title": "Public record"}]

        async def fetch(url):
            return {"url": url, "content": PROOF}

        run = explore(FunctionModel(respond), FOCUS, [], lambda: True, search=search, fetch=fetch)
        if expected:
            assert (await run)[0]["evidence"] == PROOF
            assert entries[1]["status"] == "blocked"
        else:
            with pytest.raises(ExplorationFailed, match="query-review"):
                await run
        assert reviews == [{"1": "OECD GDP", "3": "IMF GDP"}]
        assert set(calls) == expected

    asyncio.run(scenario())


def test_search_backend_falls_back_before_primary_deadline(monkeypatch):
    async def scenario():
        order = []
        stopped = asyncio.Event()

        async def run(call, *, abandon_on_cancel):
            assert abandon_on_cancel
            backend = call.keywords["backend"]
            order.append(backend)
            if backend == "google":
                try:
                    await asyncio.Event().wait()
                finally:
                    stopped.set()
            return [{"href": "https://example.org/", "title": "Public source"}]

        monkeypatch.setattr(web, "run_sync", run)
        monkeypatch.setattr(web, "FALLBACK_DELAY", 0.01)
        assert await asyncio.wait_for(web.search_web("public source"), timeout=1)
        assert order == ["google", "yahoo"] and stopped.is_set()

    asyncio.run(scenario())


def test_fast_primary_does_not_send_query_to_fallback(monkeypatch):
    async def run(call, *, abandon_on_cancel):
        assert call.keywords["backend"] == "google"
        return [{"href": "https://example.org/"}]
    monkeypatch.setattr(web, "run_sync", run)
    assert asyncio.run(web.search_web("public document"))


def test_search_snippet_and_failed_reads_never_count_as_batch_evidence():
    tracker = web.BatchEvidence()
    url = "https://example.org/doc"
    tracker.observe(ToolReturnPart("search_web_batch", [{"url": url, "snippet": "not proof"}]))
    assert not tracker.attempted
    tracker.observe(ToolReturnPart("read_web_batch", [{"url": url, "status": "denied", "content": "not proof"}]))
    assert tracker.empty and tracker.incomplete
    tracker.observe(ToolReturnPart("web_fetch", {"url": url, "content": "checked evidence"}))
    assert not tracker.empty and not tracker.incomplete


@pytest.mark.parametrize("prefix,expected", [
    ("同时读取以下两个公开网址。", True),
    ("请同时读取这两个明确网址，不先搜索。", True),
    ("请同时读取这三个明确网址，不先搜索。", False),
    ("不要同时读取下面两个网址。", False),
    ("同时读取以下两个公开网址，但别访问第二个。", False),
    ("看看这段说明：同时读取下面两个网址。", False),
    ("同时读取以下两个公开网址，等确认才执行。", False),
    ("同时读取以下两个公开网址。\n```", False),
])
def test_explicit_prefetch_requires_a_direct_unambiguous_list(prefix, expected):
    text = prefix + "\n甲：https://example.com/a\n乙：https://example.org/b"
    assert bool(web.explicit_page_reads(text)) == expected


def test_prefetch_wait_is_cancelled_with_the_user_request():
    async def scenario():
        active = asyncio.Event()
        stopped = asyncio.Event()

        async def fetch(_):
            active.set()
            try:
                await asyncio.Event().wait()
            finally:
                stopped.set()

        task = asyncio.create_task(web_batch.collect_batch(
            ["page"], fetch, deadline=10, usable=bool, phase="prefetch-test",
            cancelled=lambda: active.is_set(),
        ))
        assert await asyncio.wait_for(task, timeout=1) == {}
        assert stopped.is_set()

    asyncio.run(scenario())


def test_one_search_tool_can_collect_verified_pages_and_reuse_them(monkeypatch):
    async def scenario():
        fetches = []
        urls = {"GDP": "https://example.com/a", "IMF": "https://example.org/b"}

        async def search(query):
            return [{"href": urls[query], "title": query, "body": "unverified snippet"}]

        async def fetch(url):
            fetches.append(url)
            if url == urls["IMF"]:
                raise web.PublicFetchFailed("test safety DNS", "dns")
            return {"url": url, "title": "public dataset", "content": "actual verified body"}

        def respond(history, _):
            outcomes = [p for msg in history for p in msg.parts if isinstance(p, ToolReturnPart)]
            if not outcomes:
                return ModelResponse(parts=[ToolCallPart("search_web_batch", {
                    "queries": ["GDP", "IMF"], "read_top": True,
                }, "combined")])
            if len(outcomes) == 1:
                return ModelResponse(parts=[ToolCallPart("read_web_batch", {"urls": list(urls.values())}, "retry")])
            return ModelResponse(parts=[TextPart("done")])

        monkeypatch.setattr(web, "search_web", search)
        monkeypatch.setattr(web, "web_fetch", fetch)
        result = await Agent(FunctionModel(respond), capabilities=web.web_capabilities()).run("核查两份资料")
        outcomes = [p for msg in result.all_messages() for p in msg.parts if isinstance(p, ToolReturnPart)]
        sources = outcomes[0].content[-1]["sources"]
        assert [item["status"] for item in sources] == ["read", "dns"]
        assert sources[0]["content"] == "actual verified body"
        assert "content" not in sources[1]
        assert sorted(fetches) == sorted(urls.values())
        tracker = web.BatchEvidence()
        tracker.observe(outcomes[0])
        assert tracker.read == {urls["GDP"]} and tracker.incomplete

    asyncio.run(scenario())


def test_dns_failure_is_distinct_without_bypassing_safe_reader():
    error = ValueError('DNS resolution failed for hostname "example.org": example')
    assert web.public_fetch_failure(error).reason == "dns"


def test_signed_or_same_host_urls_do_not_start_automatic_reads():
    intro = "请同时读取以下两个公开网址。\n"
    assert not web.explicit_page_reads(intro + "甲：https://example.com/\n乙：https://example.org/a?signature=mock")
    assert not web.explicit_page_reads(intro + "甲：https://example.com/\n乙：https://www.example.com/b")


def test_pipeline_reads_early_query_while_other_search_is_waiting(monkeypatch):
    async def scenario():
        started_read = asyncio.Event()

        async def search(query):
            if query == "second subject":
                await asyncio.wait_for(started_read.wait(), 0.5)
            return [{"href": "https://fast.example.com/a" if query == "first subject" else "https://later.example.org/b"}]

        async def fetch(url):
            if "fast." in url:
                started_read.set()
            return {"url": url, "content": "Real body in fixture"}

        monkeypatch.setattr(web, "search_web", search)
        monkeypatch.setattr(web, "web_fetch", fetch)
        rows = await through_agent("search_web_batch", {"queries":["first subject","second subject"],"read_top":True})
        assert [page["query_index"] for page in rows[-1]["sources"]] == [1,2]
        assert [page["status"] for page in rows[-1]["sources"]] == ["read","read"]

    asyncio.run(scenario())


def test_pipeline_uses_independent_backup_without_reading_signed_candidate(monkeypatch):
    async def scenario():
        seen = []
        unavailable = "https://example.com/report"
        alternative = "https://example.org/report"

        async def search(query):
            return [{"href": unavailable}, {"href":"https://www.example.com/same"},
                    {"href": "https://signed.example.net/page?token=test"}, {"href": alternative}]

        async def fetch(url):
            seen.append(url)
            if url == unavailable:
                raise web.PublicFetchFailed("fixture refusal", "denied")
            return {"url":url,"content":"Source with independently readable proof."}

        monkeypatch.setattr(web, "search_web", search)
        monkeypatch.setattr(web, "web_fetch", fetch)
        rows = await through_agent("search_web_batch", {"queries":["report"],"read_top":True})
        assert seen == [unavailable,alternative]
        assert [page["url"] for page in rows[-1]["sources"]] == [alternative]
        assert rows[-1]["sources"][0]["status"] == "read"

    asyncio.run(scenario())


def test_pipeline_early_stop_for_one_fact_is_opt_in(monkeypatch):
    async def scenario():
        stopped = asyncio.Event()

        async def search(query):
            if query == "slow alternate":
                try:
                    await asyncio.Event().wait()
                finally:
                    stopped.set()
            return [{"href":"https://example.org/report","title":"Report"}]

        async def fetch(url):
            return {"url":url,"content":"Independently readable fact."}

        monkeypatch.setattr(web,"READ_GRACE",0.005)
        monkeypatch.setattr(web,"search_web",search)
        monkeypatch.setattr(web,"web_fetch",fetch)
        rows = await asyncio.wait_for(through_agent("search_web_batch", {
            "queries":["one fact","slow alternate"],"read_top":True,"minimum":1,
        }),1)
        assert stopped.is_set()
        assert rows[1]["status"] == "deferred"
        assert rows[-1]["sources"][0]["status"] == "read"

    asyncio.run(scenario())


def test_same_turn_queries_reuse_success_and_failed_attempt_across_tools(monkeypatch):
    async def scenario():
        calls = []

        async def search(query):
            calls.append(query)
            if query.casefold().startswith("unavailable"):
                raise web.ToolFailed("fixture fails")
            return [{"href": "https://example.com/report"}]

        def respond(history, _):
            count = sum(isinstance(p, ToolReturnPart) for message in history for p in message.parts)
            if count == 0:
                return ModelResponse(parts=[ToolCallPart("search_web_batch", {
                    "queries":["one fact","unavailable source"],
                }, "batch")])
            if count == 1:
                return ModelResponse(parts=[ToolCallPart("search_web", {"query":"ONE   FACT"}, "solo")])
            if count == 2:
                return ModelResponse(parts=[ToolCallPart("search_web_batch", {
                    "queries":["UNAVAILABLE   SOURCE"],
                }, "repeat")])
            return ModelResponse(parts=[TextPart("done")])

        monkeypatch.setattr(web,"search_web",search)
        await Agent(FunctionModel(respond),capabilities=web.web_capabilities()).run("核对")
        assert calls == ["one fact","unavailable source"]

    asyncio.run(scenario())


def test_chart_reuses_verified_pipeline_body_but_not_search_candidate():
    from yunyi_core.agent.visual_delivery import received_chart_source

    good, unverified = "https://example.org/verified", "https://example.com/snippet"
    tool = ToolReturnPart("search_web_batch", [
        {"status":"found","results":[{"url":unverified,"snippet":"not a source"}]},
        {"status":"evidence","sources":[{"url":good,"status":"read","content":"Verified body"}]},
    ], "test")
    assert received_chart_source(tool, good)
    assert not received_chart_source(tool, unverified)
