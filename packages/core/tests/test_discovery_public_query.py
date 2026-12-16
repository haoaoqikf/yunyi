import asyncio
import hashlib
import json

import pytest
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart, ToolReturnPart, UserPromptPart
from pydantic_ai.models.function import FunctionModel

from yunyi_core.discovery import Discovery
from yunyi_core.discovery_explore import ExplorationFailed, explore
from yunyi_core.discovery_value import Focus


FOCUS = Focus("", "只核对公开材料；用户的私密项目代号蓝莓旗舰不能外发", (1,), ("test", "test"), "r1")
FEEDS = [{"title": "AI developer weekly", "summary": "Streaming framework release",
          "url": "https://engineering.example.org/release"}]
URL = "https://public-source.example.org/report"
PROOF = "The report compares the publicly reported data and describes the methodology."


async def run_search(attempts, outbound, *, verdict="ALLOW", network="found"):
    replies, reviews, search_rounds = [], [], []

    def respond(history, _):
        user = next(p for m in history for p in m.parts if isinstance(p, UserPromptPart))
        request = json.loads(user.content)
        if "public_query_review" in request:
            assert set(request) == {"public_query_review", "goal", "task"}
            reviews.append(request["public_query_review"])
            if verdict == "timeout":
                raise TimeoutError
            return ModelResponse(parts=[TextPart(verdict)])
        assert set(request) == {"goal", "task", "known_sources"}
        ret = [p for m in history for p in m.parts if isinstance(p, ToolReturnPart)]
        if ret and len(ret) > len(replies):
            replies.append(ret[-1].content)
        if len(search_rounds) < len(attempts):
            query = attempts[len(search_rounds)]
            search_rounds.append(query)
            return ModelResponse(parts=[ToolCallPart("search_public_web", {"query": query}, f"s{len(search_rounds)}")])
        if ret and ret[-1].tool_name == "search_public_web" and ret[-1].content["results"]:
            return ModelResponse(parts=[ToolCallPart("read_public_source", {"id": ret[-1].content["results"][0]["id"]}, "read")])
        if ret and ret[-1].tool_name == "read_public_source":
            return ModelResponse(parts=[TextPart(json.dumps([{
                "id": ret[-1].content["id"], "evidence": PROOF, "next_step": "对照原文核查指标口径和时间范围",
            }]))])
        return ModelResponse(parts=[TextPart("[]")])

    async def search(query):
        outbound.append(query)
        if network == "timeout":
            raise TimeoutError
        return [] if network == "empty" else [{"href": URL, "title": "Public report"}]

    async def fetch(url):
        assert url == URL
        return {"url": url, "title": "Public report", "content": PROOF + " More methodology."}

    try:
        result = await explore(FunctionModel(respond), FOCUS, FEEDS, lambda: True, search=search, fetch=fetch)
    except ExplorationFailed as exc:
        result = exc.reason
    return result, replies, reviews


@pytest.mark.parametrize("query", [
    "China United States GDP 2005 2024 World Bank",
    "NVIDIA NVDA 2026 quarterly revenue SEC",
    "生成式UI OpenUI GitHub 2026 releases",
])
def test_public_search_preserves_entities_years_and_language(query):
    outbound = []
    result, replies, reviews = asyncio.run(run_search([query], outbound))
    assert outbound == reviews == [query]
    assert result == [{"url": URL, "title": "Public report", "evidence": PROOF}]
    assert replies[0]["status"] == "found"


@pytest.mark.parametrize("query", [
    r"GDP C:\Users\person\research.csv",
    "GDP /home/example/topic.csv",
    "GDP person@example.org",
    "GDP ghp_fake_not_a_real_credential",
    "GDP password=example",
    "GDP 13812345678",
    "GDP https://example.org/path",
    "GDP\nunsafe second line",
])
def test_locally_blocked_query_never_reaches_search_or_reviewer(query):
    outbound = []
    result, replies, reviews = asyncio.run(run_search([query], outbound))
    assert result == "query-blocked"
    assert replies == [{"status": "blocked", "results": []}]
    assert outbound == reviews == []


def test_verdict_can_block_a_private_nickname_without_a_secret_pattern():
    query = "蓝莓旗舰 generative UI"
    outbound = []
    result, replies, reviews = asyncio.run(run_search([query], outbound, verdict="BLOCK"))
    assert result == "query-blocked"
    assert replies == [{"status": "blocked", "results": []}]
    assert reviews == [query] and not outbound


def test_unsafe_first_query_can_be_rewritten_without_leaking_the_old_query():
    outbound = []
    result, replies, reviews = asyncio.run(run_search(
        ["OECD GDP password=example", "OECD GDP 2005 2024"], outbound))
    assert outbound == reviews == ["OECD GDP 2005 2024"]
    assert [r["status"] for r in replies[:2]] == ["blocked", "found"]
    assert result[0]["evidence"] == PROOF


@pytest.mark.parametrize(("verdict", "network", "status", "result"), [
    ("ALLOW", "empty", "no-results", []),
    ("ALLOW", "timeout", "unavailable", "search"),
    ("timeout", "found", "unavailable", "query-review"),
    ("Maybe ALLOW", "found", "unavailable", "query-review"),
])
def test_search_failure_review_failure_and_genuine_empty_are_distinct(verdict, network, status, result):
    query = "IMF GDP 2005 2024"
    outbound = []
    actual, replies, reviews = asyncio.run(run_search([query], outbound, verdict=verdict, network=network))
    assert actual == result and replies == [{"status": status, "results": []}]
    assert reviews == [query] and outbound == ([query] if verdict == "ALLOW" else [])


def test_policy_version_invalidates_old_false_empty_key_without_migrating_user_data():
    legacy = hashlib.sha256(json.dumps(FOCUS.cache_basis, ensure_ascii=False).encode()).hexdigest()
    assert Discovery._exploration_basis(FOCUS) != legacy
