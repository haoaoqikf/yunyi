"""以服务入口验收发现：真实 Agent/HTTP 协议与 SQLite，独立模型和公开网络夹具。"""

import hashlib
import json
import os
import sys
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from types import ModuleType, SimpleNamespace

if sys.platform != "win32":
    for name in ("win32api", "win32con", "win32job"):
        sys.modules[name] = ModuleType(name)

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "packages/core/tests"))
from fixtures.fake_provider import FakeProvider

from yunyi_core import discovery_explore
from yunyi_core.agent import runtime
from yunyi_core.agent.web import PublicFetchFailed
if sys.platform != "win32":
    from pydantic_ai.capabilities import LocalWorkspace
    runtime.WindowsWorkspace = LocalWorkspace
from yunyi_core.discovery import EXPLORATION, INBOX
from yunyi_core.discovery_value import INTENT, TASK
from yunyi_core.service import Service
from yunyi_core.storage import message, save_setting, setting

URL = "https://engineering.example.org/structured-ui"
PROOF = "Separate text deltas from typed interface events"
FEED = "Public architecture handbook documents atomic state restoration"
FEED_PROOF = "Restore focus and editor drafts together before reopening an inspector"
FILING = "https://filings.example.org/nvda-quarter"
FILING_PROOF = "Days sales outstanding increased from 60 to 64 days"
GDP_QUERY = "China US GDP comparison 2005 2024 IMF World Bank data"
GDP_DENIED = "https://data.worldbank.org/indicator/NY.GDP.MKTP.CD"
GDP_URL = "https://economy.example.org/gdp"
GDP_OBSERVATION = "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2024: 123.4"
GDP_PROOF = "The GDP comparison uses the same current US dollar series across both countries"
FEED_URL = "https://engineering.example.org/state-restoration"
EXTRA = [f"https://engineering.example.org/extra-{n}" for n in range(4)]
MULTI = [
    "streaming structured output events",
    "architecture incremental rendering",
    "architecture client interface state",
]
ranked, intents = [], []
search_timeouts = []
SUSTAINED = "英伟达、谷歌和微软的营收比较，需要核对新财报的分部收入及云业务增长"
calls, events = [], []


async def fixture_search(query):
    assert query in MULTI + ["NVIDIA NVDA quarterly earnings receivables 2026", GDP_QUERY], query
    calls.append(query)
    if query == GDP_QUERY:
        return [{"href": GDP_DENIED, "title": "World Bank GDP indicator", "body": "Official data page."},
                {"href": GDP_URL, "title": "GDP comparison source", "body": "Published series methods."}]
    if query.startswith("NVIDIA NVDA"):
        if search_timeouts:
            search_timeouts.pop()
            raise TimeoutError
        return [{"href": FILING, "title": "NVIDIA quarterly earnings", "body": "Quarterly filing example."}]
    urls = EXTRA[:1] if query == MULTI[1] else EXTRA[1:] if query == MULTI[2] else [URL]
    return [{"href": url, "title": f"Streaming structured interface events {i}", "body": "Engineering guide."}
            for i, url in enumerate(urls)]


async def fixture_data(indicator, countries, start, end, current):
    assert (indicator, countries, start, end, current()) == ("NY.GDP.MKTP.CD", ("CHN",), 2024, 2024, True)
    calls.append("dataset")
    return [GDP_OBSERVATION]


async def fixture_fetch(url):
    assert url in (URL, FILING, GDP_URL, GDP_DENIED) or url in EXTRA
    if url == GDP_DENIED:
        calls.append(url)
        raise PublicFetchFailed("403", "denied")
    if url == GDP_URL:
        calls.append(url)
        return {"url": url, "title": "GDP comparison source", "content": GDP_PROOF + ". Historical definitions follow."}
    calls.append(url)
    if url == FILING:
        return {"url": url, "title": "NVIDIA quarterly earnings",
                "content": f"{FILING_PROOF}. Management attributes the move to shipment timing and longer terms."}
    return {"url": url, "title": ("Streaming structured interface events" if url == URL else
                                 f"Restoration handbook integration example {EXTRA.index(url)}"),
            "content": f"{PROOF}. Validate every event and publish only complete component events."}


def response(payload):
    content = next((m["content"] for m in payload["messages"] if m["role"] == "user"), "")
    if isinstance(content, str) and content.startswith("你判断这段近期对话"):
        data = json.loads(content.split("数据：\n", 1)[1])
        intents.append(data)
        assert "private.invalid" not in content
        latest = data["turns"][-1]
        action, task, interest = "skip", "", ""
        if "旧问题等证据" in latest:
            intent_held.append(True)
            deadline = monotonic() + 5
            while not intent_release and monotonic() < deadline:
                sleep(.02)
            action, task = "explore", "旧问题等证据，需要核对公开的外部材料"
        elif latest.startswith("它为什么") and any("英伟达" in x for x in data["turns"][:-1]):
            action, task = "explore", "英伟达营业收入与应收账款增长的差异，需要核对财报披露"
        elif latest.startswith("还是上一个差异") and data["previous_task"]:
            action = "keep"
        elif latest == "三家的云业务为什么都在增长":
            assert {"英伟达的营收构成", "谷歌的营收构成", "微软的营收构成"} <= set(data["turns"])
            interest = SUSTAINED
        elif latest == "护城河理论":
            assert data["interest"] == SUSTAINED
        elif latest == "先别替我搜了":
            action = "pause"
        elif latest == "不用再关注这三家公司":
            action = "clear"
        return {"kind": "text", "text": json.dumps(
            {"action": action, "task": task, "interest": interest}, ensure_ascii=False)}
    if isinstance(content, str) and content.startswith("你是无工具的公开资讯筛选器。"):
        request = json.loads(content.split("数据：\n", 1)[1])
        rows = request["candidates"]
        ranked.append(rows)
        output = [{"id": row["id"], "value": 3 if row["title"] == FEED else 2,
                   "evidence": (FEED_PROOF if row["title"] == FEED else
                                GDP_OBSERVATION if row["summary"] == GDP_OBSERVATION else
                                GDP_PROOF if GDP_PROOF in row["summary"] else
                                FILING_PROOF if FILING_PROOF in row["summary"] else PROOF),
                   "next_step": "按已核对的原文设计关闭预览后的回归用例。"}
                  for row in rows if row["title"] == FEED or any(p in row["summary"] for p in (PROOF, FILING_PROOF, GDP_PROOF, GDP_OBSERVATION))]
        return {"kind": "text", "text": json.dumps(output, ensure_ascii=False)}
    if not payload.get("tools") and isinstance(content, str) and '"public_query_review"' in content:
        query = json.loads(content)["public_query_review"]
        return {"kind": "text", "text": "BLOCK" if "private-name-token" in query else "ALLOW"}
    if not payload.get("tools") and isinstance(content, str) and '"sources"' in content:
        sources = json.loads(content)["sources"]
        assert sources and PROOF in sources[0]["content"]
        return {"kind": "text", "text": json.dumps([{"id": sources[0]["id"], "evidence": PROOF,
                "next_step": "对照原文将文字流与界面事件分开验证。"}], ensure_ascii=False)}
    if not isinstance(content, str) or '"known_sources"' not in content:
        return {"kind": "text", "text": "继续处理原对话。"}
    request = json.loads(content)
    assert "query_words" not in request
    assert "fixture-secret-path" not in content
    task = request["task"]
    if "中美GDP" in task:
        tools = [m for m in payload["messages"] if m["role"] == "tool"]
        if not tools:
            return {"kind": "tool", "name": "search_public_web", "args": {"query": GDP_QUERY}}
        first = json.loads(tools[0]["content"])["results"][0]["id"]
        use_dataset = "官方序列" in task
        if len(tools) == 1:
            if use_dataset:
                return {"kind": "tool", "name": "read_official_data", "args": {
                    "id": first, "countries": ["CHN"], "start": 2024, "end": 2024,
                }}
            return {"kind": "tool", "name": "read_public_source", "args": {"id": first}}
        source = json.loads(tools[-1]["content"])
        if use_dataset:
            assert source["kind"] == "official-data"
        else:
            assert source["failures"] == [{"id": first, "reason": "denied"}]
        return {"kind": "text", "text": json.dumps([{
            "id": source["id"], "evidence": GDP_OBSERVATION if use_dataset else GDP_PROOF, "next_step": "按同一价格和货币口径核对两国历史数据。",
        }], ensure_ascii=False)}
    if "英伟达" in task:
        tools = [m for m in payload["messages"] if m["role"] == "tool"]
        if not tools:
            return {"kind": "tool", "name": "search_public_web", "args": {
                "query": "NVIDIA NVDA quarterly earnings receivables 2026",
            }}
        if not json.loads(tools[0]["content"])["results"]:
            return {"kind": "text", "text": "[]"}
        if len(tools) == 1:
            return {"kind": "tool", "name": "read_public_source", "args": {"id": "web-1"}}
        return {"kind": "text", "text": json.dumps([{
            "id": "web-1", "evidence": FILING_PROOF, "next_step": "进一步核对出货时间与回款条款的解释。",
        }], ensure_ascii=False)}
    if "没必要" in task:
        return {"kind": "text", "text": "[]"}
    tools = [m for m in payload["messages"] if m["role"] == "tool"]
    if "迟到" in task and not tools:
        held.append(True)
        deadline = monotonic() + 8
        while not release and monotonic() < deadline:
            sleep(.02)
    if "联合排序" in task:
        if len(tools) < 3:
            return {"kind": "tool", "name": "search_public_web", "args": {"query": MULTI[len(tools)]}}
        ids = [row["id"] for hit in tools[:3] for row in json.loads(hit["content"])["results"]]
        if len(tools) < 7:
            return {"kind": "tool", "name": "read_public_source", "args": {"id": ids[len(tools) - 3]}}
        return {"kind": "text", "text": json.dumps([{
            "id": ids[3], "evidence": PROOF, "next_step": "对照原文将文字流与界面事件分开验证。",
        }], ensure_ascii=False)}
    if not tools and "私密" in task:
        return {"kind": "tool", "name": "search_public_web", "args": {"query": "private-name-token data"}}
    if not tools:
        return {"kind": "tool", "name": "search_public_web", "args": {"query": "streaming structured output events"}}
    if len(tools) == 1 and "私密" not in task:
        return {"kind": "tool", "name": "read_public_source", "args": {"id": "web-1"}}
    if "私密" in task:
        assert json.loads(tools[0]["content"]) == {"status": "blocked", "results": []}
        return {"kind": "text", "text": "[]"}
    if "兼容网关" in task:
        return {"kind": "text", "text": "<DSML>unexpected tool markup</DSML>"}
    return {"kind": "text", "text": json.dumps([{
        "id": "web-1", "evidence": "fabricated origin" if "假引用" in task else PROOF,
        "next_step": "对照原文将文字流与界面事件分开验证。",
    }], ensure_ascii=False)}


def wait(predicate):
    deadline = monotonic() + 12
    while monotonic() < deadline:
        if value := predicate():
            return value
        sleep(.025)
    raise AssertionError("后台没有如期完成")


def states(service):
    with service.store.connect() as db:
        return setting(db, EXPLORATION, {})


def panel(service):
    return service.timeline()["discovery"]["items"]


def task(service, description):
    result = service.send("设定发现任务：" + description)
    service.discovery.ranking.tick()
    return result


def dialogue(service, text):
    result = service.handlers["chat.send"](text=text)
    service.discovery.ranking.tick()
    service.discovery.ranking.worker.join(8)
    with service.store.connect() as db:
        outcome = setting(db, INTENT, {})
    assert outcome.get("key", [0])[0] == result["id"], outcome
    def complete():
        with service.store.connect() as db:
            return db.execute("SELECT status FROM message WHERE id=?", (result["id"],)).fetchone()[0] == "完成"
    wait(complete)
    return outcome


held, release, intent_held, intent_release = [], [], [], []
if __name__ == "__main__":
    for key in list(os.environ):
        if key.lower() in {"all_proxy", "http_proxy", "https_proxy", "no_proxy"}:
            os.environ.pop(key, None)
    discovery_explore.search_web = fixture_search
    discovery_explore.web_fetch = fixture_fetch
    discovery_explore.fetch_world_bank = fixture_data
    with TemporaryDirectory() as root, FakeProvider("openai", [], concurrent_steps=True,
                                                     extra_response=response) as model:
        vault = SimpleNamespace(get=lambda _: "fixture-not-a-secret")
        service = Service(Path(root), lambda *args: events.append(args), vault=vault,
                          defer_polling=True, discovery_feeds=())
        try:
            with service.store.connect() as db:
                message(db, "用户", "早上好，今天怎么样？")
                db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
                           ("test", "fixture", "openai", model.base_url,
                            json.dumps([{"id": "fake", "context_window": 262144}])))
            task(service, "修复兼容网关流式图表展示原始 JSON 的问题 https://private.test/fixture-secret-path")
            service.discovery.ranking.worker.join(3)
            assert not model.requests and not panel(service), "没有选择模型时只走本地发现"
            ids = ["change:" + str(i) * 24 for i in (1, 2, 3)]
            with service.store.connect() as db:
                save_setting(db, INBOX, {"items": [{"id": id, "title": f"既有卡片{i}", "kind": "change"}
                                                   for i, id in enumerate(ids)], "batch": ids, "pending": []})
            service.handlers["provider.select"](id="test", model="fake")
            service.discovery.ranking.tick()
            wait(lambda: any(x["rows"] for x in states(service).values()))
            wait(lambda: ranked)
            service.discovery.ranking.worker.join(5)
            assert [x["id"] for x in panel(service)] == ids
            assert calls == ["streaming structured output events", URL]
            service.dismiss_discovery(ids[1])
            items = panel(service)
            assert [x["id"] for x in items[:2]] == [ids[0], ids[2]] and len(items) == 3
            assert items[2]["source"]["url"] == URL and URL in items[2]["draft"]
            service.dismiss_discovery(all=True)
            assert not panel(service)
            service.discovery.changed()
            service.discovery.ranking.tick()
            service.discovery.ranking.worker.join(3)
            assert len(calls) == 2
            previous = len(states(service))
            task(service, "研究私密项目 private-name-token 展示问题")
            wait(lambda: len(states(service)) > previous)
            assert next(reversed(states(service).values()))["status"] == "blocked"
            assert len(calls) == 2 and not panel(service)
            previous = len(states(service))
            task(service, "排查假引用是否被错误接收")
            wait(lambda: len(states(service)) > previous)
            assert len(calls) == 4 and not panel(service)
            task(service, "排查迟到的流式资料是否串到下一任务")
            wait(lambda: held)
            task(service, "当前没必要查新的资料")
            release.append(True)
            service.discovery.ranking.worker.join(6)
            service.discovery.ranking.tick()
            service.discovery.ranking.worker.join(6)
            assert len(calls) == 4 and not panel(service)
            assert not dialogue(service, "元素周期表是什么？")["task"]
            with service.store.connect() as db:
                save_setting(db, INBOX, {"due": (service.discovery.now() - timedelta(seconds=1)).isoformat()})
            n = len(model.requests)
            service.discovery.tick()
            service.discovery.feed_worker.join(3)
            service.discovery.ranking.tick()
            service.discovery.ranking.worker.join(3)
            assert len(model.requests) == n and not panel(service)
            assert not any(name == "notification" for name, *_ in events)
        finally:
            service.close()

        reopened = Service(Path(root), lambda *args: None, vault=vault, defer_polling=True, discovery_feeds=())
        try:
            n = len(model.requests)
            reopened.discovery.ranking.tick()
            reopened.discovery.ranking.worker.join(3)
            assert not panel(reopened) and len(model.requests) == n
            with reopened.store.connect() as db:
                db.execute("""INSERT INTO provider(id,name,api,base_url,models)
                              SELECT 'other','另一供应商',api,base_url,models FROM provider WHERE id='test'""")
            held.clear()
            release.clear()
            task(reopened, "排查迟到的结果是否会在换模型后执行")
            wait(lambda: held)
            reopened.handlers["provider.select"](id="other", model="fake")
            release.append(True)
            reopened.discovery.ranking.worker.join(6)
            assert not panel(reopened) and len(calls) == 4
            n = len(model.requests)
            task(reopened, "当前没必要从旧模型接着搜索")
            reopened.discovery.ranking.worker.join(6)
            assert len(model.requests) > n and len(calls) == 4, "新模型无需授权即可处理当前任务"
            with reopened.store.connect() as db:
                stamp = reopened.discovery.now().isoformat()
                db.executemany(
                    "INSERT INTO discovery_signal(url,feed,title,summary,published) VALUES (?,?,?,?,?)",
                    ((FEED_URL, "官方手册", FEED, FEED_PROOF, stamp),
                     ("https://engineering.example.org/noise", "新闻",
                      "CSS streaming release announced today", "Generic weekly packaging release.", stamp),
                     ("https://engineering.example.org/repost", "订阅转载",
                      "Restoration handbook integration example 2", "Reposted without an original excerpt.", stamp)),
                )
            task(reopened, "排查侧栏恢复与流式界面的联合排序")
            reopened.discovery.ranking.worker.join(10)
            rows = ranked[-1]
            assert any(x["title"] == FEED for x in rows) and any(PROOF in x["summary"] for x in rows), (rows, calls, states(reopened))
            assert len(calls[4:]) == 7 and calls[4:7] == MULTI, calls
            cards = panel(reopened)
            assert len(cards) == 2 and cards[0]["source"]["url"] == FEED_URL, cards
            assert cards[1]["finding"] == "new_discovery" and "time" not in cards[1]["source"]
            assert cards[0]["evidence"] == FEED_PROOF and cards[1]["evidence"] == PROOF
            assert not any("packaging" in card["title"] or "announced" in card["title"] for card in cards)
            assert sum(x["title"] == cards[1]["title"] for x in rows) == 1, "订阅转载与探索原文应在评分前合并"
            reopened.dismiss_discovery(cards[1]["id"])
            assert panel(reopened) == cards[:1], "忽略同一事实后不能从另一渠道重新出现"
            assert not any(name == "notification" for name, *_ in events)
            print("PASS 跨通道同批精排、强订阅胜过弱搜索、三个查询四次取证、证据和日期区分、拒绝噪声")
        finally:
            reopened.close()
        with TemporaryDirectory() as natural_root:
            natural = Service(Path(natural_root), lambda *args: None, vault=vault,
                              defer_polling=True, discovery_feeds=())
            try:
                with natural.store.connect() as db:
                    db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
                               ("test", "fixture", "openai", model.base_url,
                                json.dumps([{"id": "fake", "context_window": 262144}])))
                natural.handlers["provider.select"](id="test", model="fake")
                n = len(calls)
                assert not dialogue(natural, "英伟达的营收构成是什么？")["task"] and len(calls) == n
                active = dialogue(natural, "它为什么还有更多没收回来的钱？我想核对最近两季度。")
                assert "英伟达" in active["task"] and calls[n:] == ["NVIDIA NVDA quarterly earnings receivables 2026", FILING]
                cards = panel(natural)
                assert len(cards) == 1 and cards[0]["source"]["url"] == FILING
                assert cards[0]["evidence"] == FILING_PROOF
                natural.dismiss_discovery(all=True)
                again = dialogue(natural, "还是上一个差异，口径没变。")
                assert again["task"] == active["task"] and again["version"] == active["version"]
                assert calls[n:] == ["NVIDIA NVDA quarterly earnings receivables 2026", FILING]
                assert not dialogue(natural, "你觉得上海冬天适合跑步吗？")["task"]
                assert not dialogue(natural, "访问 https://private.invalid/this-private-token")["task"]
                assert calls[n:] == ["NVIDIA NVDA quarterly earnings receivables 2026", FILING] and not panel(natural)
                natural.handlers["chat.send"](text="旧问题等证据的方向到底要怎么核对？")
                natural.discovery.ranking.tick()
                wait(lambda: intent_held)
                natural.handlers["chat.send"](text="我先问个新话题，上海冬天适合跑步吗？")
                intent_release.append(True)
                natural.discovery.ranking.worker.join(6)
                natural.discovery.ranking.tick()
                natural.discovery.ranking.worker.join(6)
                with natural.store.connect() as db:
                    assert not setting(db, INTENT)["task"]
                assert calls[n:] == ["NVIDIA NVDA quarterly earnings receivables 2026", FILING] and not panel(natural)
            finally:
                sleep(.5)
                natural.close()
        print("PASS 自然追问、代词、换题、无证据保持空栏、私密话题不搜索")
        print("主动探索核心端到端通过：默认运行、无模型回退、提供方切换、实际工具链、满栏补位、去重、隐私、假证据、过期结果、两小时复查与重启")

        with TemporaryDirectory() as root:
            clock = [natural.discovery.now()]
            data = Path(root)

            def start():
                instance = Service(data, lambda *args: None, vault=vault, defer_polling=True, discovery_feeds=())
                instance.discovery.now = lambda: clock[0]
                return instance

            new = start()
            try:
                with new.store.connect() as db:
                    db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
                               ("test", "fixture", "openai", model.base_url,
                                json.dumps([{"id": "fake", "context_window": 262144}])))
                new.handlers["provider.select"](id="test", model="fake")
                n = len(calls)
                dialogue(new, "元素周期表是什么？")
                assert not panel(new) and len(calls) == n, "单次知识问答不触发搜索"
                for body in ("英伟达的营收构成", "谷歌的营收构成", "微软的营收构成"):
                    dialogue(new, body)
                assert not panel(new) and len(calls) == n
                search_timeouts.append(True)
                first = dialogue(new, "三家的云业务为什么都在增长？")
                assert first["interest"] == SUSTAINED and not first["task"]
                assert len(calls) == n + 1
                assert not panel(new)
                failure = next(iter(states(new).values()))
                assert failure["status"] == "failed" and failure["retry"]["reason"] == "search", failure
                after = dialogue(new, "护城河理论")
                assert not after["task"] and after["interest"] == SUSTAINED
                assert first["interest_until"] == after["interest_until"] and len(calls) == n + 1
            finally:
                sleep(.5)
                new.close()

            new = start()
            try:
                new.discovery.ranking.tick()
                new.discovery.ranking.worker.join(6)
                assert len(calls) == n + 1 and not panel(new), "重启不绕过退避"
                clock[0] += timedelta(seconds=61)
                new.discovery.tick()
                new.discovery.ranking.tick()
                new.discovery.ranking.worker.join(10)
                assert calls[n:] == ["NVIDIA NVDA quarterly earnings receivables 2026",
                                      "NVIDIA NVDA quarterly earnings receivables 2026", FILING], calls[n:]
                cards = panel(new)
                assert len(cards) == 1 and cards[0]["source"]["url"] == FILING
                assert cards[0]["evidence"] == FILING_PROOF
                assert next(iter(states(new).values()))["status"] == "evidence"
                now = clock[0]
                clock[0] += timedelta(days=5)
                with new.store.connect() as db:
                    assert not new.discovery._dialogue(db)
                    assert new.discovery._current_exploration_focus(db).task == SUSTAINED
                clock[0] += timedelta(days=3)
                with new.store.connect() as db:
                    assert new.discovery._current_exploration_focus(db) is None
                clock[0] = now
                dialogue(new, "先别替我搜了")
                with new.store.connect() as db:
                    assert new.discovery._current_exploration_focus(db) is None
                    assert setting(db, INTENT)["interest"] == SUSTAINED
                dialogue(new, "不用再关注这三家公司")
                assert len(calls) == n + 3
                with new.store.connect() as db:
                    assert "interest" not in setting(db, INTENT)
            finally:
                sleep(.5)
                new.close()
        from yunyi_core.discovery import _article_topics, _topic_candidates
        assert all(entity in _topic_candidates(entity + "的营收组成") for entity in ("英伟达", "谷歌", "微软"))
        mixed = _topic_candidates("我想了解一下生成式UI")
        assert "生成式 ui" in mixed
        assert _article_topics("生成式UI的实际案例", {"生成式 ui": {"生成式 UI"}})
        print("PASS 反复关注后换题仍保留方向；单次问答保持安静；搜索超时后重启退避、下次轮询恢复并真实入栏；暂停与清除；中文和中英混合召回")

        with TemporaryDirectory() as root:
            macro = Service(Path(root), lambda *args: None, vault=vault, defer_polling=True, discovery_feeds=())
            try:
                with macro.store.connect() as db:
                    db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
                               ("test", "fixture", "openai", model.base_url,
                                json.dumps([{"id": "fake", "context_window": 262144}])))
                macro.handlers["provider.select"](id="test", model="fake")
                with macro.store.connect() as db:
                    save_setting(db, TASK, {"text": "对比近20年中美GDP，核对国际机构的历史序列", "version": 1})
                    # 一条与宏观主题无关的技术订阅，不应再限制出站词汇。
                    db.execute("INSERT INTO discovery_signal(url,feed,title,summary,published) VALUES (?,?,?,?,?)",
                               (FEED_URL, "技术手册", FEED, FEED_PROOF, macro.discovery.now().isoformat()))
                    focus = macro.discovery._current_exploration_focus(db)
                    legacy = hashlib.sha256(json.dumps(focus.cache_basis, ensure_ascii=False).encode()).hexdigest()
                    save_setting(db, EXPLORATION, {legacy: {"status": "empty", "rows": []}})
                n = len(calls)
                macro.discovery.ranking.tick()
                macro.discovery.ranking.worker.join(8)
                assert calls[n] == GDP_QUERY and sorted(calls[n+1:]) == sorted([GDP_DENIED, GDP_URL]), calls[n:]
                current = states(macro)
                assert current[legacy]["status"] == "empty"
                assert current[macro.discovery._exploration_basis(focus)]["status"] == "evidence"
                assert any(card.get("source", {}).get("url") == GDP_URL for card in panel(macro))
                print("PASS 旧空缓存不覆盖新查询，中美 GDP 实体和年份完整到达搜索，官方页 403 后同轮换源查证并通过排序")
                macro.dismiss_discovery(all=True)
                with macro.store.connect() as db:
                    save_setting(db, TASK, {"text": "对比中美GDP并核对官方序列", "version": 2})
                n = len(calls)
                macro.discovery.changed()
                macro.discovery.ranking.tick()
                macro.discovery.ranking.worker.join(8)
                assert calls[n:] == [GDP_QUERY, "dataset"], calls[n:]
                assert any(card.get("source", {}).get("url") == GDP_DENIED and card["evidence"] == GDP_OBSERVATION
                           for card in panel(macro)), (panel(macro), states(macro))
                print("PASS 官方数据从受控接口经探索、SQLite 和精排完整进入发现")
            finally:
                macro.close()
