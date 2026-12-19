import asyncio
import json
import os
import statistics
import sys
import time
from unittest.mock import patch

from pydantic_ai import Agent
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import FunctionModel
from yunyi_core.agent import web

SITES = {
    0: ["https://example.com/ai-results", "https://example.net/alternate-ai-results"],
    1: ["https://example.org/cloud-finance", "https://www.iana.org/alternate-cloud"],
    2: ["https://www.rfc-editor.org/market-report", "https://www.w3.org/alternate-market"],
}
QUERIES = ["example AI financial results", "example cloud financial results", "example market public report"]

async def sample(case):
    queries = QUERIES if case != 'one-fact' else ['yearly revenue example value', 'example yearly revenue figure', 'annual revenue figure example']
    start = time.perf_counter()
    reads = []
    times = []
    search_done = []
    def ms(): return round((time.perf_counter()-start)*1000, 1)
    async def search(query):
        idx = queries.index(query)
        await asyncio.sleep([.12, .30, .70][idx])
        search_done.append(ms())
        return [{"href":url, "title": query, "body":"summary, not evidence"} for url in SITES[idx]]
    async def fetch(url):
        reads.append(url)
        await asyncio.sleep(.78 if case == 'critical-path' and url == SITES[0][0] else .24)
        if case == "replace" and url == SITES[1][0]:
            raise web.PublicFetchFailed("fixture local refusal", "denied")
        times.append(ms())
        return {"url":url,"title":"Synthetic source","content":"Public page test fixture. " * 8 + ("Annual revenue equals 123." if case == "one-fact" else url)}
    model_calls = []
    def respond(history, _):
        model_calls.append(1)
        if any(isinstance(p, ToolReturnPart) for p in history[-1].parts):
            return ModelResponse(parts=[TextPart("done")])
        args = {"queries":queries, "read_top":True}
        if case == "one-fact" and os.environ.get("YUNYI_BENCH_MINIMUM") == "1":
            args["minimum"] = 1
        return ModelResponse(parts=[ToolCallPart("search_web_batch", args, "batch")])
    with patch.object(web,"search_web",search), patch.object(web,"web_fetch",fetch):
        result = await Agent(FunctionModel(respond),capabilities=web.web_capabilities()).run("用三路检索分别核对")
    content = next(p.content for msg in result.all_messages() for p in msg.parts
                   if isinstance(p,ToolReturnPart) and p.tool_name=="search_web_batch")
    rows = next((row["sources"] for row in content if "sources" in row), [])
    count = sum(row.get("status")=="read" for row in rows)
    covered = count if case != "one-fact" else int(any("Annual revenue equals 123." in row.get("content", "") for row in rows if row.get("status") == "read"))
    return {"first_body_ms":min(times,default=None),"last_search_ms":max(search_done,default=None),"complete_ms":ms(),
            "evidence":count,"facts":covered,"requests":len(reads),"model_turns":len(model_calls)}

async def main():
    runs = int(sys.argv[1]) if len(sys.argv)>1 else 5
    cases = tuple(sys.argv[2:]) or ("healthy","replace","critical-path","one-fact")
    for case in cases:
        samples=[await sample(case) for _ in range(runs)]
        print(json.dumps({"case":case,"runs":runs,"median":{key:statistics.median(r[key] for r in samples) for key in samples[0]},
            "min_complete_ms":min(r["complete_ms"] for r in samples),"max_complete_ms":max(r["complete_ms"] for r in samples),"samples":samples},ensure_ascii=False),flush=True)

if __name__ == "__main__": asyncio.run(main())
