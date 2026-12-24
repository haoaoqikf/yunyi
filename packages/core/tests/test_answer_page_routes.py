import json

import pytest

from support import harness
from yunyi_core.agent import web


OPENING = "先看整体。"
TOPICS = "## 观察甲\n\n看输入。\n\n## 观察乙\n\n看输出。"
PLAN = {"regions": [{"kind": "flow", "items": ["t0"]}, {"kind": "cards", "items": ["t1", "t2"]}]}
VISUAL = {"type": "panel", "title": "内置观测", "layout": {"type": "chart", "kind": "bar",
    "x": {"label": "阶段"}, "y": {"label": "数量"}, "categories": ["甲", "乙"],
    "series": [{"label": "计划", "values": [5, 9]}]}}
WITH_VISUAL = {"regions": [{"kind": "flow", "items": ["t0"]},
    {"kind": "main", "items": ["v1", "t1"]}, {"kind": "flow", "items": ["t2"]}]}


def raw(text, plan=PLAN):
    return OPENING + "\n\n<!-- yunyi-page: " + json.dumps(plan, ensure_ascii=False) + " -->\n\n" + text


def run(app, provider, question):
    app.discovery.changed = lambda: None
    events = []
    app.chat.emit = lambda name, value: events.append(value) if name == "chat.stream" else None
    out = app.send(question, viewport={"width": 1707, "height": 864})
    reply = next(m for m in app.timeline()["messages"] if m.get("reply_to") == out["id"])
    req = [r["body"] for r in provider.requests if r["body"].get("stream")]
    assert len(req) == 1
    request = str(req[0]["messages"])
    assert "regions" in request and "1707" in request and "864" in request
    assert reply["detail"]["answer_page"]["source"] == "model", reply
    assert "yunyi-page" not in reply["body"]
    return reply, events, req[0]


@pytest.mark.parametrize("window", [262144, 32768])
def test_plain_agent_and_compact_agent_deliver_same_page(tmp_path, vault, window):
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": raw(TOPICS)}], context_window=window) as (app, provider):
        reply, _, _ = run(app, provider, "分析虚构流程里输入与输出的含义，不联网。")
        assert reply["detail"]["answer_page"]["regions"][-1]["items"] == ["t1", "t2"]


def test_native_panel_page_stays_with_same_verified_panel(tmp_path, vault):
    payload = {"body": OPENING, "answer_page": WITH_VISUAL, "component": VISUAL, "tail": TOPICS}
    with harness(tmp_path, vault, steps=[{"kind":"text","text":json.dumps(payload,ensure_ascii=False)}]) as (app, provider):
        reply, events, req = run(app, provider, "请用内置组合面板展示这组离线虚构样例，不联网。")
        layout = reply["detail"]["answer_page"]
        assert any("v:内置观测" in section["items"] for section in layout["regions"])
        assert reply["detail"]["components"][0]["layout"]["series"][0]["values"] == [5, 9]
        assert any(f.get("answer_page") and f["components"] for f in events)
        assert "面板 JSON 的 answer_page 字段" in str(req["messages"])


def test_research_page_uses_checked_sources_in_first_answer(tmp_path, vault, monkeypatch):
    urls = ["https://example.com/a", "https://example.org/b"]
    reads=[]
    async def fetch(url):
        reads.append(url)
        return {"url":url,"content":"受控公开原文示例。"}
    monkeypatch.setattr(web,"web_fetch",fetch)
    payload = f"## 观察甲\n\n核对[来源甲]({urls[0]})。\n\n## 观察乙\n\n核对[来源乙]({urls[1]})。"
    with harness(tmp_path, vault, steps=[{"kind":"text","text":raw(payload)}]) as (app, provider):
        reply, _, _ = run(app, provider, "同时读取下面两个网址。\n甲：" + "\n乙：".join(urls))
        assert set(reads) == set(urls)
        assert all(url in reply["body"] for url in urls)


def test_typed_single_visual_uses_same_page_contract(tmp_path, vault):
    args = {"body":OPENING,"title":"内置观测","answer_page":WITH_VISUAL,
            "unit":"件","categories":["甲","乙"],"series":[{"label":"金额","values":[5,9]}],"tail":TOPICS}
    with harness(tmp_path,vault,steps=[{"kind":"tool","name":"deliver_line_chart","args":args}]) as (app,provider):
        reply,_,req=run(app,provider,"请画一张折线图并解释。只用离线虚构样例：甲5、乙9件。")
        assert "deliver_line_chart" in str(req["tools"])
        assert reply["detail"]["components"][0]["layout"]["series"][0]["values"] == [5, 9]


def test_batched_report_validates_one_page_over_three_charts(tmp_path, vault):
    values=[("现金流",[4,5]),("营收",[10,20]),("利润",[2,3])]
    charts=[{"title":title,"kind":"bar","axis":"q","unit":"亿元",
             "series":[{"label":title,"values":series}]} for title,series in values]
    plan={"regions":[{"kind":"flow","items":["t0"]},
                     {"kind":"main","items":["v:营收","t1"]},
                     {"kind":"group","items":["v:利润","v:现金流","t2"]}]}
    args={"summary":OPENING,"axes":[{"key":"q","label":"季度","categories":["Q1","Q2"]}],
          "charts":charts,"answer_page":plan,
          "sections":[{"heading":"盈利","explanation":"只核对原值。","figures":["营收","利润"]},
                      {"heading":"现金流说明","explanation":"补充现金流。","figures":["现金流"]}]}
    with harness(tmp_path,vault,steps=[{"kind":"tool","name":"deliver_chart_group","args":args}]) as (app,provider):
        reply,_,req=run(app,provider,"分析 A、B 季营收（10/20 亿元）、利润（2/3 亿元）和现金流（4/5 亿元），分章阅读，只用给定数据，不联网。")
        assert "deliver_chart_group" in str(req["tools"])
        assert {c["title"]:c["layout"]["series"][0]["values"] for c in reply["detail"]["components"]} == dict(values)


def test_general_visual_delivery_accepts_timeline_and_compiles_unbound_page(tmp_path, vault):
    timeline = {"type":"timeline","items":[{"time":"2026-01-01","label":"立项"},{"time":"2026-02-01","label":"交付"}]}
    body = "完整解释：" + "保留项目时间和来源信息。" * 25
    with harness(tmp_path, vault, steps=[
        {"kind":"tool","name":"deliver_visual","args":{"title":"项目证据","layout":timeline}},
        {"kind":"text","text":body},
    ]) as (app, provider):
        sent = app.send("分析虚构项目的安排和风险，只使用本地演示数据，不联网。")
        reply = next(m for m in app.timeline()["messages"] if m.get("reply_to")==sent["id"])
        detail = reply["detail"]
        assert detail["components"][0]["layout"] == timeline
        assert "未能生成" not in reply["body"]
        assert not detail["answer_page"].get("document")
        assert any(r["kind"]=="main" for r in detail["answer_page"]["regions"])
