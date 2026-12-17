import asyncio
import json
from decimal import Decimal

import httpx
import pytest
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart, ToolReturnPart, UserPromptPart
from pydantic_ai.models.function import FunctionModel

from yunyi_core.agent.web import PublicFetchFailed, public_fetch_failure
from yunyi_core.discovery_datasets import observations, valid_range, world_bank_indicator
from yunyi_core.discovery_explore import ExplorationFailed, explore
from yunyi_core.discovery_value import Focus, article, evaluate


BANK = "https://data.worldbank.org/indicator/NY.GDP.MKTP.CD"
PEER = "https://ourworldindata.org/economic-growth"
OTHER = "https://www.data.worldbank.org/indicator/NY.GDP.PCAP.CD"
PROOF = "The public dataset identifies historical GDP observations and documents the reported measurement."
FOCUS = Focus("", "用公开数据核对中美 GDP", (1,), ("test", "test"), "r1")
OBS = "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2024: 123.4"


async def fixture(fetch, *, use_data=False, fetch_data=None, output=None, urls=(BANK, OTHER, PEER), stale=None):
    received = []

    def respond(history, _):
        req = json.loads(next(p.content for m in history for p in m.parts if isinstance(p, UserPromptPart)))
        if "public_query_review" in req:
            return ModelResponse(parts=[TextPart("ALLOW")])
        returned = [p for m in history for p in m.parts if isinstance(p, ToolReturnPart)]
        if not returned:
            return ModelResponse(parts=[ToolCallPart("search_public_web", {"query": "World Bank China US GDP 2024"}, "s")])
        if len(returned) == 1 and use_data:
            return ModelResponse(parts=[ToolCallPart("read_official_data", {
                "id": "web-1", "countries": ["CHN"], "start": 2024, "end": 2024,
            }, "d")])
        if len(returned) == 1 or use_data and len(returned) == 2 and returned[-1].content["status"] != "read":
            return ModelResponse(parts=[ToolCallPart("read_public_source", {"id": "web-1"}, "r")])
        received.append(returned[-1].content)
        source = received[-1]
        proof = output or (OBS if source.get("kind") == "official-data" else PROOF)
        return ModelResponse(parts=[TextPart(json.dumps([{
            "id": source["id"], "evidence": proof, "next_step": "核对同一口径下的历年指标数据",
        }] if source.get("id") else []))])

    async def search(_query):
        return [{"href": url, "title": "GDP source"} for url in urls]

    model = FunctionModel(respond)
    try:
        result = await explore(model, FOCUS, [], stale or (lambda: True),
                               search=search, fetch=fetch, fetch_data=fetch_data)
    except ExplorationFailed as exc:
        result = exc
    return result, received


def test_denied_source_recovers_in_same_parallel_read_and_skips_same_host():
    entered = set()
    both = asyncio.Event()

    async def fetch(url):
        entered.add(url)
        if len(entered) == 2:
            both.set()
        await asyncio.wait_for(both.wait(), 1)
        if url == BANK:
            raise PublicFetchFailed("403", "denied")
        return {"url": url, "content": PROOF}

    result, [reply] = asyncio.run(fixture(fetch))
    assert entered == {BANK, PEER}
    assert reply["id"] == "web-3" and reply["failures"] == [{"id": "web-1", "reason": "denied"}]
    assert result == [{"url": PEER, "title": "GDP source", "evidence": PROOF}]


def test_rate_limit_and_timeout_are_not_empty_and_preserve_retry_delay():
    async def fetch(url):
        if url == BANK:
            response = httpx.Response(429, headers={"Retry-After": "1200"})
            raise public_fetch_failure(httpx.HTTPStatusError("limit", request=httpx.Request("GET", url), response=response))
        raise TimeoutError

    result, [reply] = asyncio.run(fixture(fetch))
    assert result.reason == "fetch:rate-limited,timeout" and result.retry_after == 1200
    assert reply["status"] == "unavailable" and len(reply["failures"]) == 2


@pytest.mark.parametrize("kind,reason", [("redirect", "different-source"), ("summary", "insufficient-text"),
                                         ("binary", "unsupported-content")])
def test_bad_web_evidence_cannot_be_used(kind, reason):
    async def fetch(url):
        if kind == "binary":
            return None
        return {"url": PEER if kind == "redirect" else url, "content": PROOF if kind == "redirect" else "short"}

    result, [reply] = asyncio.run(fixture(fetch, urls=(BANK,)))
    assert result.reason == "fetch:" + reason
    assert reply["status"] == "unavailable"


@pytest.mark.parametrize("proof,true_evidence", [(OBS, True), ("CHN 2024: 123", False), (OBS[:-1] + "9", False)])
def test_official_evidence_must_match_an_entire_observation(proof, true_evidence):
    async def fetch(_url):
        pytest.fail("structured API should not call webpage reader")

    async def data(indicator, countries, start, end, current):
        assert (indicator, countries, start, end, current()) == ("NY.GDP.MKTP.CD", ("CHN",), 2024, 2024, True)
        return [OBS]

    result, [reply] = asyncio.run(fixture(fetch, use_data=True, fetch_data=data, output=proof))
    assert reply["kind"] == "official-data"
    if true_evidence:
        assert result == [{"url": BANK, "title": "GDP source", "evidence": OBS, "evidence_kind": "official-data"}]
    else:
        assert result.reason == "evidence"


def test_api_timeout_does_not_block_web_fallback():
    async def fetch(url):
        if url == BANK:
            raise PublicFetchFailed("403", "denied")
        return {"url": url, "content": PROOF}

    async def data(*_):
        raise TimeoutError

    result, _ = asyncio.run(fixture(fetch, use_data=True, fetch_data=data))
    assert result[0]["url"] == PEER


def test_validates_indicator_country_year_numeric_and_does_not_invent_missing_values():
    row = {"indicator": {"id": "NY.GDP.MKTP.CD", "value": "GDP (current US$)"}, "countryiso3code": "CHN",
           "date": "2024", "value": Decimal("123.4")}
    def parse(entry):
        return observations([{"pages": 1, "total": 1}, [entry]], "NY.GDP.MKTP.CD", "CHN", 2024, 2024)
    assert parse(row) == [OBS]
    assert parse({**row, "value": None}) == []
    for changes in ({"date": "2023"}, {"countryiso3code": "USA"}, {"value": "123.4"}, {"value": True},
                    {"indicator": {"id": "NY.GDP.PCAP.CD", "value": "GDP per capita"}}):
        with pytest.raises(ValueError):
            parse({**row, **changes})
    assert world_bank_indicator(BANK) == "NY.GDP.MKTP.CD"
    assert world_bank_indicator(PEER) is None
    assert not valid_range(["not-a-country"], 2024, 2024)
    assert not valid_range(["CHN"], 1980, 2024)


def test_switching_task_while_sources_are_reading_drops_all_late_evidence():
    current = True
    async def fetch(url):
        nonlocal current
        current = False
        return {"url": url, "content": PROOF}
    assert asyncio.run(fixture(fetch, stale=lambda: current))[0] == []


def test_ranking_cannot_trim_an_official_observation():
    item = article("public", {"title": "Official data", "summary": OBS, "feed": "World Bank",
                              "evidence_kind": "official-data"})

    def answer(proof):
        return lambda *_: json.dumps([{
            "id": "public", "value": 2, "evidence": proof, "next_step": "核对同一口径下的历年指标数据",
        }])

    assert evaluate(answer(OBS), FOCUS, [item], lambda: True)["public"][2] == OBS
    with pytest.raises(ValueError):
        evaluate(answer(OBS[:-2]), FOCUS, [item], lambda: True)


def test_adapter_calls_only_official_endpoint_with_small_requests(monkeypatch):
    from yunyi_core import discovery_datasets
    requested = []
    client = httpx.AsyncClient

    def handle(request):
        requested.append(request.url)
        country = request.url.path.split("/")[3]
        return httpx.Response(200, json=[{"pages": 1, "total": 1}, [{
            "indicator": {"id": "NY.GDP.MKTP.CD", "value": "GDP (current US$)"},
            "countryiso3code": country, "date": "2024", "value": 123.4,
        }]])

    monkeypatch.setattr(discovery_datasets.httpx, "AsyncClient", lambda **kw:
                        client(transport=httpx.MockTransport(handle), **kw))
    lines = asyncio.run(discovery_datasets.fetch_world_bank(
        "NY.GDP.MKTP.CD", ("CHN", "USA"), 2024, 2024, lambda: True))
    assert lines == [OBS, OBS.replace("CHN", "USA")]
    assert len(requested) == 2
    for url in requested:
        assert url.scheme == "https" and url.host == "api.worldbank.org"
        assert dict(url.params) == {"date": "2024:2024", "format": "json"}


def test_official_429_stops_next_batch_and_reads_retry_after(monkeypatch):
    from yunyi_core import discovery_datasets
    requested = []
    client = httpx.AsyncClient

    def limit(request):
        requested.append(request.url)
        return httpx.Response(429, headers={"Retry-After": "1800"})

    monkeypatch.setattr(discovery_datasets.httpx, "AsyncClient", lambda **kw:
                        client(transport=httpx.MockTransport(limit), **kw))
    with pytest.raises(PublicFetchFailed) as failure:
        asyncio.run(discovery_datasets.fetch_world_bank(
            "NY.GDP.MKTP.CD", ("CHN", "JPN", "KOR", "USA"), 2005, 2024, lambda: True))
    assert failure.value.reason == "rate-limited" and failure.value.retry_after == 1800
    assert len(requested) == 2


def test_foreground_indicator_route_rejects_untrusted_url_shapes():
    from yunyi_core.discovery_datasets import world_bank_observations_request

    origin = "https://api.worldbank.org"
    path = "/v2/country/CHN/indicator/NY.GDP.MKTP.CD"
    query = "?date=2020:2022&format=json"
    assert world_bank_observations_request(origin + path + query) == ("NY.GDP.MKTP.CD", "CHN", 2020, 2022)
    for url in (
        "http://api.worldbank.org" + path + query,
        "https://api.worldbank.org.evil.example" + path + query,
        "https://api.worldbank.org@127.0.0.1" + path + query,
        "https://api.worldbank.org:444" + path + query,
        origin + path + query + "&redirect=http://127.0.0.1",
        origin + path + query + "&format=json",
        origin + path.replace("CHN", "ZZZ") + query,
        origin + path + "?date=1960:2026&format=json",
    ):
        assert world_bank_observations_request(url) is None


def test_foreground_tool_verifies_official_rows_without_redirects(monkeypatch):
    import asyncio

    import httpx

    from yunyi_core.agent.web import web_fetch
    from yunyi_core import discovery_datasets

    url = "https://api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD?date=2020:2022&format=json"
    original = httpx.AsyncClient
    checked = []
    payload = [{"total": 1, "pages": 1}, [{
        "countryiso3code": "CHN", "date": "2020", "value": 14996414166715.1,
        "indicator": {"id": "NY.GDP.MKTP.CD", "value": "GDP (current US$)"},
    }]]

    def handle(request):
        checked.append(str(request.url))
        return httpx.Response(200, json=payload)

    def client(**kwargs):
        assert kwargs["follow_redirects"] is False
        return original(transport=httpx.MockTransport(handle), **kwargs)

    monkeypatch.setattr(discovery_datasets.httpx, "AsyncClient", client)
    result = asyncio.run(web_fetch(url))
    assert checked == [url]
    assert result["url"] == url
    assert "CHN 2020: 14996414166715.1" in result["content"]

    payload[1][0]["countryiso3code"] = "USA"
    with pytest.raises(discovery_datasets.PublicFetchFailed, match="无法核验"):
        asyncio.run(web_fetch(url))


def test_value_ranking_close_waits_for_worker_start(monkeypatch):
    from threading import Event, Thread, current_thread

    from yunyi_core import discovery_value

    started, unblock_start, joined, close_waiting = Event(), Event(), Event(), Event()
    errors = []

    class PausedStart:
        def __init__(self, **kwargs):
            pass

        def start(self):
            started.set()
            if not unblock_start.wait(3):
                raise AssertionError("test did not unblock worker start")

        def join(self, timeout):
            if not unblock_start.is_set():
                raise RuntimeError("cannot join thread before it is started")
            joined.set()

    monkeypatch.setattr(discovery_value, "Thread", PausedStart)
    ranking = discovery_value.ValueRanking(None, lambda: (None, []), lambda *_: None)
    real_lock = ranking.lock

    class ProbeLock:
        def __enter__(self):
            if current_thread() is closer:
                close_waiting.set()
            return real_lock.__enter__()

        def __exit__(self, *exc):
            return real_lock.__exit__(*exc)

    def close():
        try:
            ranking.close()
        except RuntimeError as exc:
            errors.append(exc)
            close_waiting.set()

    starter = Thread(target=ranking.tick, daemon=True)
    closer = Thread(target=close, daemon=True)
    ranking.lock = ProbeLock()
    starter.start()
    try:
        assert started.wait(2)
        closer.start()
        assert close_waiting.wait(2)
        # The lock is held until the start operation finishes.
        assert not joined.is_set()
    finally:
        unblock_start.set()
        starter.join(timeout=2)
        if closer.ident is not None:
            closer.join(timeout=2)
    assert not errors
    assert joined.is_set()



def test_intent_drops_invalid_optional_interest_but_requires_public_task():
    import json
    from yunyi_core.discovery_value import Focus, infer_intent

    focus = Focus("", "", (0, 1), None, "")
    turns = [{"body": "在发现后台查中美 GDP 口径，不登记提醒。"}]
    task = "查询中美现价美元 GDP 的公开统计口径"
    response = {"action": "explore", "task": task, "interest": "带入私密邮箱 hidden@example.com"}
    def answer(prompt, *_):
        assert "不是「不要搜索」" in prompt
        return json.dumps(response)
    assert infer_intent(answer, turns, "", "", focus, lambda: True) == (task, "", "explore")
    response.update(action="pause", task="", interest=task)
    assert infer_intent(answer, turns, "", "", focus, lambda: True) == ("", "", "pause")
    response.update(action="explore", task="带入私密邮箱 hidden@example.com")
    with pytest.raises(ValueError, match="Invalid public topic"):
        infer_intent(answer, turns, "", "", focus, lambda: True)


def test_registered_indicator_skips_directory_lookup_but_requires_real_observation():
    async def scenario():
        async def no_search(_):
            pytest.fail("registered indicator should not need search")
        async def no_page(_):
            pytest.fail("registered indicator should not need a web page")
        calls = []
        async def data(indicator, countries, start, end, current):
            calls.append((indicator, countries, start, end, current()))
            return [OBS]
        def respond(history, _):
            returned = [p for m in history for p in m.parts if isinstance(p, ToolReturnPart)]
            if not returned:
                return ModelResponse(parts=[ToolCallPart("read_official_data", {
                    "id": "https://unregistered.example.org/private", "countries": ["CHN"], "start": 2024, "end": 2024,
                }, "bad")])
            if len(returned) == 1:
                assert returned[-1].content["status"] == "invalid-request"
                return ModelResponse(parts=[ToolCallPart("read_official_data", {
                    "id": "worldbank-gdp-usd", "countries": ["CHN"], "start": 2024, "end": 2024,
                }, "data")])
            assert returned[-1].content["kind"] == "official-data"
            return ModelResponse(parts=[TextPart(json.dumps([{
                "id": returned[-1].content["id"], "evidence": OBS, "next_step": "核对同一口径下的历年指标数据",
            }]))])
        found = await explore(FunctionModel(respond), FOCUS, [], lambda: True,
                              search=no_search, fetch=no_page, fetch_data=data)
        assert calls == [("NY.GDP.MKTP.CD", ("CHN",), 2024, 2024, True)]
        assert found[0]["url"] == BANK and found[0]["evidence"] == OBS
    asyncio.run(scenario())


def test_empty_discovery_rechecks_after_all_feeds_fail_and_resets_after_a_valid_empty_feed(
    tmp_path, vault, monkeypatch,
):
    from datetime import datetime, timedelta, timezone
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from threading import Thread

    from yunyi_core.discovery import Discovery, EMPTY_INTERVAL, INBOX
    from yunyi_core.discovery_feeds import Feed
    from yunyi_core.service import Service
    from yunyi_core.storage import save_setting, setting

    original = datetime(2026, 12, 19, tzinfo=timezone.utc)
    stamp = original
    requests = []
    first = (503, b"temporary error")
    second = (200, b"not RSS")

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(self.path)
            status, body = first if self.path == "/first" else second
            self.send_response(status)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_):
            pass

    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    monkeypatch.setattr(Discovery, "now", staticmethod(lambda: stamp))
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        base = f"http://127.0.0.1:{server.server_port}"

        def start():
            app = Service(
                tmp_path / "data", lambda *_: None, vault, defer_polling=True,
                discovery_feeds=[Feed("fixture 1", base + "/first", ("127.0.0.1",)),
                                 Feed("fixture 2", base + "/second", ("127.0.0.1",))],
            )
            app.discovery.changed = lambda: None
            return app

        def scan(app):
            app.discovery.tick()
            active = app.discovery.feed_worker
            if active:
                active.join(5)
                assert not active.is_alive()
            with app.store.connect() as db:
                return setting(db, INBOX)

        app = start()
        try:
            with app.store.connect() as db:
                save_setting(db, INBOX, {"due": stamp.isoformat()})
            retry_at = original + timedelta(minutes=1)
            assert scan(app)["due"] == retry_at.isoformat()
            assert requests == ["/first", "/second"]

            app.close()
            app = start()
            stamp = retry_at - timedelta(seconds=1)
            assert scan(app)["due"] == retry_at.isoformat()
            assert len(requests) == 2
            app.discovery.next_check = 0
            stamp = retry_at
            retry_again = retry_at + timedelta(minutes=5)
            assert scan(app)["due"] == retry_again.isoformat()
            assert len(requests) == 4

            app.discovery.next_check = 0
            stamp = retry_again
            second = (200, b"<rss><channel></channel></rss>")
            assert scan(app) == {"due": (stamp + EMPTY_INTERVAL).isoformat()}
            assert requests == ["/first", "/second"] * 3
            assert app.handlers["timeline"]()["discovery"]["items"] == []
        finally:
            app.close()
            server.shutdown()
            worker.join(5)
