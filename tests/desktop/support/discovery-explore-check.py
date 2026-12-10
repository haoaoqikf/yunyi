"""以服务入口验收发现：真实 Agent/HTTP 协议与 SQLite，独立模型和公开网络夹具。"""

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
from yunyi_core.discovery import EXPLORATION, INBOX
from yunyi_core.service import Service
from yunyi_core.storage import message, save_setting, setting

URL = "https://engineering.example.org/structured-ui"
PROOF = "Separate text deltas from typed interface events"
calls, events = [], []


async def fixture_search(query):
    assert query == "streaming structured output events", query
    calls.append(query)
    return [{"href": URL, "title": "Streaming structured interface events", "body": "Engineering guide."}]


async def fixture_fetch(url):
    assert url == URL
    calls.append(url)
    return {"url": url, "title": "Streaming structured interface events",
            "content": f"{PROOF}. Validate every event and publish only complete component events."}


def response(payload):
    content = next((m["content"] for m in payload["messages"] if m["role"] == "user"), "")
    if not payload.get("tools") and isinstance(content, str) and '"sources"' in content:
        sources = json.loads(content)["sources"]
        assert sources and PROOF in sources[0]["content"]
        return {"kind": "text", "text": json.dumps([{"id": sources[0]["id"], "evidence": PROOF,
                "next_step": "对照原文将文字流与界面事件分开验证。"}], ensure_ascii=False)}
    if not isinstance(content, str) or '"query_words"' not in content:
        return {"kind": "text", "text": "继续处理原对话。"}
    request = json.loads(content)
    assert "private-name-token" not in request["query_words"]
    task = request["task"]
    if "没必要" in task:
        return {"kind": "text", "text": "[]"}
    tools = [m for m in payload["messages"] if m["role"] == "tool"]
    if "迟到" in task and not tools:
        held.append(True)
        deadline = monotonic() + 8
        while not release and monotonic() < deadline:
            sleep(.02)
    if not tools and "私密" in task:
        return {"kind": "tool", "name": "search_public_web", "args": {"query": "private-name-token data"}}
    if not tools:
        return {"kind": "tool", "name": "search_public_web", "args": {"query": "streaming structured output events"}}
    if len(tools) == 1 and "私密" not in task:
        return {"kind": "tool", "name": "read_public_source", "args": {"id": "web-1"}}
    if "私密" in task:
        assert json.loads(tools[0]["content"]) == []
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


def consent_card(service):
    return next((x for x in service.timeline()["surfaces"]
                 if x["payload"].get("mode") == "discovery_grant" and x["phase"] == "pending"), None)


held, release = [], []
if __name__ == "__main__":
    for key in list(os.environ):
        if key.lower() in {"all_proxy", "http_proxy", "https_proxy", "no_proxy"}:
            os.environ.pop(key, None)
    discovery_explore.search_web = fixture_search
    discovery_explore.web_fetch = fixture_fetch
    with TemporaryDirectory() as root, FakeProvider("openai", [], concurrent_steps=True,
                                                     extra_response=response) as model:
        vault = SimpleNamespace(get=lambda _: "fixture-not-a-secret")
        service = Service(Path(root), lambda *args: events.append(args), vault=vault,
                          defer_polling=True, discovery_feeds=())
        try:
            with service.store.connect() as db:
                db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
                           ("test", "fixture", "openai", model.base_url,
                            json.dumps([{"id": "fake", "context_window": 262144}])))
                save_setting(db, "model", {"id": "test", "model": "fake"})
            question = task(service, "修复兼容网关流式图表展示原始 JSON 的问题")
            service.discovery.ranking.worker.join(3)
            assert not model.requests and not panel(service)
            service._maybe_offer_discovery()
            card = consent_card(service)
            assert card["message"] == question["id"] and card["payload"]["provider_name"] == "fixture"
            assert service.send("开启主动探索")["locate_message"] == question["id"]
            assert service.act(card["id"], "skip_discovery", card["revision"])["applied"]
            service._maybe_offer_discovery()
            assert not consent_card(service) and not model.requests
            service.send("开启主动探索")
            card = consent_card(service)
            ids = ["change:" + str(i) * 24 for i in (1, 2, 3)]
            with service.store.connect() as db:
                save_setting(db, INBOX, {"items": [{"id": id, "title": f"既有卡片{i}", "kind": "change"}
                                                   for i, id in enumerate(ids)], "batch": ids, "pending": []})
            assert service.act(card["id"], "allow_discovery", card["revision"])["applied"]
            service.discovery.ranking.tick()
            wait(lambda: any(x["rows"] for x in states(service).values()))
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
            with service.store.connect() as db:
                message(db, "用户", "随口聊聊，元素周期表是什么？")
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
            reopened.providers.select("other", "fake")
            task(reopened, "核对新模型是否继承主动探索授权")
            reopened.discovery.ranking.worker.join(3)
            assert len(model.requests) == n
            reopened.send("开启主动探索")
            card = consent_card(reopened)
            assert card["payload"]["provider_name"] == "另一供应商"
            reopened.providers.select("test", "fake")
            assert not reopened.act(card["id"], "allow_discovery", card["revision"])["applied"]

            held.clear()
            release.clear()
            task(reopened, "排查撤回时迟到的搜索是否会执行")
            wait(lambda: held)
            reopened.send("关闭主动探索")
            release.append(True)
            reopened.discovery.ranking.worker.join(6)
            assert not panel(reopened) and len(calls) == 4
            n = len(model.requests)
            task(reopened, "核对撤回后不会重新发送摘要")
            reopened.discovery.ranking.worker.join(3)
            assert len(model.requests) == n and not consent_card(reopened)

            reopened.send("开启主动探索")
            card = consent_card(reopened)
            reopened.emergency_stop()
            assert not reopened.act(card["id"], "allow_discovery", card["revision"])["applied"]
        finally:
            reopened.close()
        print("主动探索核心端到端通过：首次授权、拒绝、提供方切换、撤回、实际工具链、满栏补位、去重、隐私、假证据、过期结果、两小时复查与重启")
