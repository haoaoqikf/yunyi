import json

from support import harness

from yunyi_core.agent import runtime, web


def capture_stages(app):
    stages = []
    app.chat.emit = lambda event, frame: stages.append(frame.get("stage")) if event == "chat.stream" else None
    return stages


def assert_subsequence(stages, *expected):
    index = 0
    for stage in stages:
        if stage == expected[index]:
            index += 1
            if index == len(expected):
                return
    assert False, stages


def test_forged_web_answer_is_not_published_when_all_batch_reads_fail(tmp_path, vault, monkeypatch):
    async def failed(_url):
        raise web.PublicFetchFailed("blocked", "denied")

    monkeypatch.setattr(web, "web_fetch", failed)
    urls = ["https://example.com/a", "https://example.org/b"]
    steps = [
        {"kind": "tool", "name": "read_web_batch", "args": {"urls": urls, "minimum": 2}},
        {"kind": "text", "text": "我已核对两份网页，两篇都证实了这个结论。"},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _provider):
        app.discovery.changed = lambda: None
        app.send("请联网读取这两个公开网页并比较正文：\n" + "\n".join(urls))
        reply = app.timeline()["messages"][-1]
        assert reply["body"] == web.NO_BATCH_EVIDENCE
        assert reply["detail"]["web_evidence"] == {
            "verified": 0, "unavailable": 2, "reasons": {"denied": 2},
        }


def test_multiple_public_pages_keep_checked_partial_result(tmp_path, vault, monkeypatch):
    urls = ["https://example.com/a", "https://example.org/b"]

    async def read(url):
        if url == urls[1]:
            raise web.PublicFetchFailed("blocked", "denied")
        return {"url": url, "content": "公开原文已获取"}

    monkeypatch.setattr(web, "web_fetch", read)
    monkeypatch.setattr(runtime, "explicit_page_reads", lambda _: None)
    steps = [
        {"kind": "tool", "name": "read_web_batch", "args": {"urls": urls, "minimum": 2}},
        {"kind": "text", "text": f"第一份原文已核实：[原文]({urls[0]})。第二份未能读取：[待核对]({urls[1]})。"},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _provider):
        app.discovery.changed = lambda: None
        frames = capture_stages(app)
        app.send("请联网读取两个公开网页的正文：\n" + "\n".join(urls))
        assert_subsequence(frames, "waiting_model", "reading_web", "summarizing_web")
        reply = app.timeline()["messages"][-1]
        body = reply["body"]
        assert "部分网页未读到" in body
        assert "第一份原文已核实" in body
        assert urls[0] in body and urls[1] not in body
        assert reply["detail"]["web_evidence"] == {
            "verified": 1, "unavailable": 1, "reasons": {"denied": 1},
        }


def test_explicit_sources_are_available_to_first_model_request(tmp_path, vault, monkeypatch):
    urls = ["https://example.com/a", "https://example.org/b"]
    attempts = []

    async def fetch(url):
        attempts.append(url)
        if url == urls[1]:
            raise web.PublicFetchFailed("blocked", "denied")
        return {"url": url, "content": "实际读到的公开数据：42"}

    monkeypatch.setattr(web, "web_fetch", fetch)
    with harness(tmp_path, vault, steps=[{
        "kind": "text", "text": f"结果是 42：[来源]({urls[0]})；[另一个网址]({urls[1]})。",
    }]) as (app, provider):
        app.discovery.changed = lambda: None
        frames = capture_stages(app)
        app.send(f"同时读取下面两个网址。\n甲：{urls[0]}\n乙：{urls[1]}")
        assert_subsequence(frames, "waiting_model", "reading_web", "summarizing_web")
        final = app.timeline()["messages"][-1]["body"]
        streams = [request["body"] for request in provider.requests if request["body"].get("stream")]
        assert len(streams) == 1
        assert "实际读到的公开数据：42" in str(streams[0]["messages"])
        assert sorted(attempts) == sorted(urls)
        assert "结果是 42" in final and urls[0] in final and urls[1] not in final


def test_failed_explicit_sources_do_not_spend_a_model_round(tmp_path, vault, monkeypatch):
    async def failed(_url):
        raise web.PublicFetchFailed("DNS failed", "dns")
    monkeypatch.setattr(web, "web_fetch", failed)
    with harness(tmp_path, vault, steps=[]) as (app, provider):
        app.discovery.changed = lambda: None
        frames = capture_stages(app)
        app.send("请同时读取以下两个公开网址。\n甲：https://example.com/a\n乙：https://example.org/b")
        assert "reading_web" in frames and "summarizing_web" not in frames
        reply = app.timeline()["messages"][-1]
        assert reply["body"] == web.NO_BATCH_EVIDENCE
        assert reply["detail"]["web_evidence"] == {
            "verified": 0, "unavailable": 2, "reasons": {"dns": 2},
        }
        assert not any(request["body"].get("stream") for request in provider.requests)


def test_search_snippets_are_not_reported_as_verified_synthesis(tmp_path, vault, monkeypatch):
    async def search(_query):
        return [{"title": "搜索标题", "href": "https://example.com/a", "body": "只有摘要"}]

    monkeypatch.setattr(web, "search_web", search)
    steps = [
        {"kind": "tool", "name": "search_web_batch", "args": {"queries": ["公开信息"]}},
        {"kind": "text", "text": "只找到了检索线索，没有读取正文。"},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _provider):
        app.discovery.changed = lambda: None
        frames = capture_stages(app)
        app.send("在网上找一下公开信息的检索线索。")
        assert "reading_web" in frames and "summarizing_web" not in frames
        assert "只找到了检索线索" in app.timeline()["messages"][-1]["body"]


def test_evidence_summary_is_aggregate_only_and_clears_after_recovery():
    urls = ["https://example.com/1?q=private", "https://example.org/2", "https://example.net/3"]
    evidence = web.BatchEvidence()
    evidence.observe_batch([
        {"url": urls[0], "status": "denied"}, {"url": urls[1], "status": "timeout"},
        {"url": urls[2], "status": "dns"}, {"url": urls[0], "status": "deferred"},
    ])
    assert evidence.summary() == {"verified": 0, "unavailable": 3,
                                  "reasons": {"denied": 1, "timeout": 1, "dns": 1}}
    evidence.observe_batch([{"url": u, "status": "read", "content": "evidence"} for u in urls])
    assert evidence.summary() is None


def test_unread_web_reference_is_not_clickable_when_response_contains_a_panel(tmp_path, vault, monkeypatch):
    from yunyi_core.replies import _SIMPLE

    good, unread = "https://example.com/read", "https://example.org/unread"

    async def fetch(url):
        if url == unread:
            raise web.PublicFetchFailed("blocked", "denied")
        return {"url": url, "content": "公开报价：两个已核实方案分别为120和90元。"}

    monkeypatch.setattr(web, "web_fetch", fetch)
    monkeypatch.setattr(runtime, "explicit_page_reads", lambda _: None)
    output = f"已核对报价：[读到的原文]({good})；[待核对]({unread})。\n"
    output += json.dumps({"component": _SIMPLE}, ensure_ascii=False)
    output += f"\n图后说明。未读的网址：{unread}。"
    steps = [
        {"kind": "tool", "name": "read_web_batch", "args": {"urls": [good, unread], "minimum": 2}},
        {"kind": "text", "text": output},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _provider):
        app.discovery.changed = lambda: None
        app.send("读两篇公开资料，把确认的报价和出处呈现出来。\n" + good + "\n" + unread)
        reply = app.timeline()["messages"][-1]
        body = reply["body"]
        assert web.PARTIAL_BATCH_EVIDENCE in body
        assert f"[读到的原文]({good})" in body
        assert unread not in body
        assert "待核对" in body and "未核实来源" in body
        panel, = reply["detail"]["components"]
        assert panel["layout"] == _SIMPLE["layout"]
        assert body[:panel["after"]].rstrip().endswith("待核对。")
        assert body[panel["after"]:].strip().startswith("图后说明。")
        assert reply["detail"]["web_evidence"] == {
            "verified": 1, "unavailable": 1, "reasons": {"denied": 1},
        }


def test_explicit_next_read_recovers_one_temporary_timeout_without_repeating_denials(tmp_path, vault, monkeypatch):
    from collections import Counter
    from yunyi_core.service import Service

    good, slow, blocked, stalled = (f"https://{name}.example/source" for name in ("good", "slow", "blocked", "stalled"))
    calls = Counter()

    async def read(url):
        calls[url] += 1
        if url == blocked:
            raise web.PublicFetchFailed("blocked", "rate-limited")
        if url == stalled or url == slow and calls[url] == 1:
            raise web.PublicFetchFailed("read not finished", "timeout")
        return {"url": url, "content": f"已读公开样本：{url}"}

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    monkeypatch.setattr(web, "web_fetch", read)
    steps = [
        {"kind": "tool", "name": "read_web_batch", "args": {"urls": [good, slow, blocked, stalled], "minimum": 4}},
        {"kind": "tool", "name": "read_web_batch", "args": {"urls": [good, slow, blocked, stalled], "minimum": 4}},
        {"kind": "tool", "name": "read_web_batch", "args": {"urls": [good, slow, blocked, stalled], "minimum": 4}},
        {"kind": "text", "text": f"[首份资料]({good})与[再次读取]({slow})可互相参考。"},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        app.discovery.changed = lambda: None
        app.handlers["chat.send"](text="读取公开资料，保留已核对的来源。")
        answer = app.timeline()["messages"][-1]
        assert calls == Counter({good: 1, slow: 2, blocked: 1, stalled: 2})
        assert answer["detail"]["web_evidence"] == {
            "verified": 2, "unavailable": 2, "reasons": {"rate-limited": 1, "timeout": 1},
        }
        assert f"]({good})" in answer["body"] and f"]({slow})" in answer["body"]
        assert len(provider.requests) == 4


def test_summary_distinguishes_deferred_and_unsupported_without_replacing_known_failure():
    evidence = web.BatchEvidence()
    evidence.observe_batch([
        {"url": "https://example.com/missing", "status": "unsupported-content"},
        {"url": "https://example.org/denied", "status": "denied"},
        {"url": "https://example.org/denied", "status": "deferred"},
        {"url": "https://example.net/queued", "status": "same-host-deferred"},
        {"url": "https://example.edu/first", "status": "read", "content": "已核实的正文"},
    ])
    assert evidence.summary() == {
        "verified": 1, "unavailable": 3, "reasons": {"unsupported-content": 1, "denied": 1, "deferred": 1},
    }


def test_source_recheck_reads_only_the_supplied_failed_page(tmp_path, vault, monkeypatch):
    good = "https://good.example/report"
    late = "https://late.example/report"
    attempts = []

    async def fetch(url):
        attempts.append(url)
        if url == late and attempts.count(late) == 1:
            raise web.PublicFetchFailed("timed out", "timeout")
        return {"url": url, "title": "公开数据", "content": "补读正文" if url == late else "先读正文"}

    monkeypatch.setattr(web, "web_fetch", fetch)
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": f"原结论 <{good}>。"}]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(f"同时读取以下两个公开网址。\n来源甲：{good}\n来源乙：{late}")
        answer = app.timeline()["messages"][-1]
        assert answer["detail"]["web_recheck"] == [late]
        before = len(provider.requests)
        duplicate = app.handlers["chat.retry_web_source"](id=answer["id"], index=0)
        assert duplicate == {"status": "read", "url": late, "title": "公开数据", "excerpt": "补读正文"}
        assert len(provider.requests) == before
        assert attempts.count(late) == 2 and attempts.count(good) == 1
        assert app.timeline()["messages"][-1]["body"] == answer["body"]

    signed = "https://late.example/source?access_token=one"
    assert web.supplied_recheck_urls(f"读一下 {signed}", [signed, late]) == []
