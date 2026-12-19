from support import harness
import pytest


AXIS = {"key": "all", "label": "年份", "categories": ["2020", "2021", "2022"]}
BAR = {"title": "营收", "kind": "bar", "axis": "all", "unit": "亿元",
       "series": [{"label": "企业", "values": [3, 4, 5]}]}
LINE = {"title": "增长率", "kind": "line", "axis": "growth", "unit": "%",
        "series": [{"label": "企业", "values": [33.33, 25]}]}
GROWTH_AXIS = {"key": "growth", "label": "年份", "categories": ["2021", "2022"]}
QUESTION = "用上传资料的营收数据，给我两张内置图：营收和增长率。不要联网。"


def batch(charts, axes, summary="根据现有资料整理。"):
    return {"kind": "tool", "name": "deliver_chart_group",
            "args": {"summary": summary, "axes": axes, "charts": charts}}


def test_batch_renders_two_charts_in_one_agent_response(tmp_path, vault):
    with harness(tmp_path, vault, steps=[batch([BAR, LINE], [AXIS, GROWTH_AXIS])]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(QUESTION)
        reply = app.timeline()["messages"][-1]
        assert reply["body"] == "根据现有资料整理。", reply
        parts = reply["detail"]["components"]
        assert [part["title"] for part in parts] == ["营收", "增长率"]
        assert parts[1]["layout"]["categories"] == GROWTH_AXIS["categories"]
        assert parts[1]["layout"]["series"][0]["values"] == [33.33, 25]
        requests = [entry["body"] for entry in provider.requests if entry["body"].get("stream")]
        assert len(requests) == 1
        tools = {tool["function"]["name"] for tool in requests[0]["tools"]}
        assert "deliver_chart_group" in tools
        assert not {"web_search", "web_fetch"} & tools


def test_batch_retries_failed_chart_without_replacing_valid_chart(tmp_path, vault):
    steps = [
        batch([BAR, LINE], [AXIS]),   # First response omits the second chart's axis.
        batch([LINE], [GROWTH_AXIS], summary="不覆盖首轮正文。"),
    ]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(QUESTION)
        reply = app.timeline()["messages"][-1]
        assert reply["body"] == "根据现有资料整理。", reply
        assert [part["title"] for part in reply["detail"]["components"]] == ["营收", "增长率"]
        requests = [entry["body"] for entry in provider.requests if entry["body"].get("stream")]
        assert len(requests) == 2


def test_batch_preserves_opening_and_chart_when_repair_truncates(tmp_path, vault):
    limit = {"kind": "text", "text": "", "finish_reason": "length"}
    with harness(tmp_path, vault, steps=[batch([BAR, LINE], [AXIS]), limit, limit]) as (app, _):
        app.discovery.changed = lambda: None
        app.send(QUESTION)
        reply = app.timeline()["messages"][-1]
        assert "根据现有资料整理。" in reply["body"]
        assert "已保留完成的图表" in reply["body"]
        assert [part["title"] for part in reply["detail"]["components"]] == ["营收"]


def test_batch_does_not_render_if_the_required_url_was_not_read(tmp_path, vault):
    question = "先读取公开数据，只用这次读取到的记录。给我两张内置图。\nhttps://example.com/data"
    with harness(tmp_path, vault, steps=[batch([BAR, LINE], [AXIS, GROWTH_AXIS])]) as (app, _):
        app.discovery.changed = lambda: None
        app.send(question)
        reply = app.timeline()["messages"][-1]
        assert reply["body"] == "未读到你指定的来源，本轮未生成图表。", reply
        assert not (reply["detail"] or {}).get("components")


def test_batch_reuses_one_public_source_for_both_charts(tmp_path, vault, monkeypatch):
    from yunyi_core.agent import web

    url = "https://example.com/data"
    reads = []

    async def web_fetch(url: str):
        reads.append(url)
        return {"url": url, "title": "公开数据", "content": "2020: 3, 2021: 4, 2022: 5"}

    monkeypatch.setattr(web, "web_fetch", web_fetch)
    question = f"先读取公开数据，只用这次读取到的记录。给我两张内置图。\n{url}"
    steps = [
        {"kind": "tool", "name": "web_fetch", "args": {"url": url}},
        batch([BAR, LINE], [AXIS, GROWTH_AXIS]),
    ]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(question)
        reply = app.timeline()["messages"][-1]
        assert url in reply["body"], reply
        assert [part["title"] for part in reply["detail"]["components"]] == ["营收", "增长率"]
        assert reads == [url]
        assert len([entry for entry in provider.requests if entry["body"].get("stream")]) == 2


@pytest.mark.parametrize("declared_units", [True, False])
def test_registered_public_series_overrides_wrong_model_numbers(tmp_path, vault, monkeypatch, declared_units):
    from yunyi_core import discovery_datasets

    url = "https://api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD?date=2020:2022&format=json"
    reads = []

    async def read_public_indicator(request_url):
        reads.append(request_url)
        return {"url": request_url, "title": "世界银行公开原始观测", "content": "\n".join(
            f"GDP (current US$) [NY.GDP.MKTP.CD] | CHN {year}: {value}"
            for year, value in [(2020, 3_000_000_000_000), (2021, 4_000_000_000_000), (2022, 5_000_000_000_000)]
        )}

    monkeypatch.setattr(discovery_datasets, "read_public_indicator", read_public_indicator)
    question = f"只用这次读取到的记录，给我两张内置图：中国GDP和同比增长率，保留两位。\n{url}"
    bar_unit, rate_unit = ("万亿美元", "%") if declared_units else ("", "")
    bar = {**BAR, "title": "中国 GDP", "unit": bar_unit,
           "appearance": {"color": "teal", "highlight": "2022"},
           "series": [{"label": "中国", "values": [999, 999, 999]}]}
    line = {**LINE, "title": "GDP 同比增长率", "unit": rate_unit,
            "appearance": {"color": "purple", "lineStyle": "dashed"},
            "series": [{"label": "中国", "values": [999, 999]}]}
    steps = [
        {"kind": "tool", "name": "web_fetch", "args": {"url": url}},
        batch([bar, line], [AXIS, GROWTH_AXIS], summary="增长 999%。"),
    ]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(question)
        reply = app.timeline()["messages"][-1]
        import json
        request = next(entry["body"] for entry in provider.requests if entry["body"].get("stream"))
        schema = next(tool["function"] for tool in request["tools"] if tool["function"]["name"] == "deliver_chart_group")
        assert '"values"' not in json.dumps(schema["parameters"])
        assert url in reply["body"] and "999" not in reply["body"], reply
        parts = reply["detail"]["components"]
        assert [part["layout"]["y"]["unit"] for part in parts] == [bar_unit or "美元", "%"]
        assert [part["layout"]["series"][0]["values"] for part in parts] == [
            [3, 4, 5] if declared_units else [3_000_000_000_000, 4_000_000_000_000, 5_000_000_000_000],
            [33.33, 25],
        ]
        assert [part["layout"]["appearance"] for part in parts] == [
            {"color": "teal", "highlight": "2022"}, {"color": "purple", "lineStyle": "dashed"},
        ]
        assert len(parts[0]["period_binding"]) == 24
        assert parts[0]["period_binding"] == parts[1]["period_binding"]
        assert all(card["layout"]["select"] == "point" for card in parts)
        assert reads == [url]


def test_unnumbered_chart_group_also_uses_single_response(tmp_path, vault):
    question = "用已有财务数据做一组图表，分析经营变化。不要联网。"
    with harness(tmp_path, vault, steps=[batch([BAR, LINE], [AXIS, GROWTH_AXIS])]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(question)
        reply = app.timeline()["messages"][-1]
        assert [part["title"] for part in reply["detail"]["components"]] == ["营收", "增长率"]
        assert len([entry for entry in provider.requests if entry["body"].get("stream")]) == 1


def test_group_count_does_not_misread_twelve_or_explicit_negation():
    from yunyi_core.agent.visual_delivery import chart_group_size

    assert chart_group_size("不要画两张图，只画一张柱状图。") == 0
    assert chart_group_size("给我12张图。") == 0
    assert chart_group_size("给我2张图。") == 2
    assert chart_group_size("用现有数据做一组图表。") is None


def test_batch_appearance_uses_named_shared_color_and_keeps_override_and_data(tmp_path, vault):
    step = batch([
        {**BAR, "appearance": {"highlight": "2022", "labels": "focus", "foo": 1}},
        {**LINE, "appearance": {"colors": {"企业": "teal"}, "lineStyle": "dashed", "color": "url(bad)"}},
    ], [AXIS, GROWTH_AXIS])
    step["args"]["appearance"] = {"colorBy": "series", "colors": {"企业": "blue", "不存在": "pink"}}
    with harness(tmp_path, vault, steps=[step]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(QUESTION)
        parts = app.timeline()["messages"][-1]["detail"]["components"]
        assert [part["layout"]["appearance"] for part in parts] == [
            {"colorBy": "series", "colors": {"企业": "blue"}, "highlight": "2022", "labels": "focus"},
            {"colorBy": "series", "colors": {"企业": "teal"}, "lineStyle": "dashed"},
        ]
        assert [part["layout"]["series"][0]["values"] for part in parts] == [[3, 4, 5], [33.33, 25]]
        assert len([entry for entry in provider.requests if entry["body"].get("stream")]) == 1


def test_typed_chart_style_survives_saved_reply(tmp_path, vault):
    step = {"kind": "tool", "name": "deliver_bar_chart", "args": {
        "body": "可以这样看。", "title": "示例订单", "unit": "件", "categories": ["甲", "乙"],
        "series": [{"label": "订单", "values": [4, 6]}], "tail": "",
        "appearance": {"color": "#007755", "highlight": "乙", "labels": "focus", "different": True},
    }}
    with harness(tmp_path, vault, steps=[step]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send("给我一个柱状图示例，改用深青绿并强调乙。")
        parts = app.timeline()["messages"][-1]["detail"]["components"]
        assert parts[0]["layout"]["appearance"] == {"color": "#007755", "highlight": "乙", "labels": "focus"}
        assert parts[0]["layout"]["series"][0]["values"] == [4, 6]
        assert len([entry for entry in provider.requests if entry["body"].get("stream")]) == 1


def test_batch_defaults_distinguish_metrics_but_keep_comparison_identity():
    from yunyi_core.chart_schema import batch_chart_appearance
    entities = {}
    first = {"kind": "bar", "series": [{"label": "A"}, {"label": "B"}]}
    second = {"kind": "line", "series": [{"label": "B"}, {"label": "A"}]}
    single = {"kind": "line", "series": [{"label": "A"}]}
    assert batch_chart_appearance(first, {}, {}, index=0, count=3, entities=entities) == {
        "colorBy": "series", "colors": {"A": "blue", "B": "teal"},
    }
    assert batch_chart_appearance(second, {}, {}, index=1, count=3, entities=entities) == {
        "colorBy": "series", "colors": {"A": "blue", "B": "teal"},
    }
    assert batch_chart_appearance(single, {}, {}, index=2, count=3, entities=entities) == {"color": "purple"}
    assert batch_chart_appearance(single, {"palette": "teal"}, {"color": "orange"}, index=2, count=3, entities=entities) == {
        "palette": "teal", "color": "orange",
    }


@pytest.mark.parametrize("inject_value", [False, True])
def test_self_contained_financial_reply_uses_only_one_output_tool(tmp_path, vault, monkeypatch, inject_value):
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    charts = [{"title": name, "kind": "bar", "metric": name} for name in ("营收", "净利润", "经营现金流")]
    output = {"kind": "tool", "name": "deliver_chart_group",
              "args": {"summary": "三项表现同步上升。", "sections": None, "charts": charts}}
    question = ("只用下面虚构材料，不联网。按所给年度交付营收、净利润、经营现金流三张柱状图，"
                "分别用蓝、青绿、紫色。先一句总判断，再把图放在关联文字附近。"
                "2020/2021/2022 年，营收 100/124/150 亿元，净利润 12/16/21 亿元，经营现金流 15/19/26 亿元。")
    rejected = {"kind": "tool", "name": "deliver_chart_group",
                "args": {"summary": "这份错误输出不能改动数据。", "sections": None, "charts": [
                    {**charts[0], "values": [999, 999, 999]}, *charts[1:],
                ]}}
    steps = [rejected, output] if inject_value else [output]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(question)
        reply = app.timeline()["messages"][-1]
        assert [part["layout"]["series"][0]["values"] for part in reply["detail"]["components"]] == [
            [100,124,150], [12,16,21], [15,19,26]]
        requests = [item["body"] for item in provider.requests if item["body"].get("stream")]
        assert len(requests) == 1
        assert [tool["function"]["name"] for tool in requests[0]["tools"]] == ["deliver_chart_group"]


def test_known_numbers_without_explicit_chart_request_do_not_force_group_schema(tmp_path, vault, monkeypatch):
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    request = ("只用下面虚构材料，不联网。用一句话说明经营情况。"
               "2020/2021/2022 年，营收 100/124/150 亿元，净利润 12/16/21 亿元，经营现金流 15/19/26 亿元。")
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": "三项同步上升。"}]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(request)
        reply = app.timeline()["messages"][-1]
        assert reply["body"] == "三项同步上升。"
        assert not reply["detail"].get("components")
        stream = next(item["body"] for item in provider.requests if item["body"].get("stream"))
        functions = {tool["function"]["name"]: tool["function"] for tool in stream.get("tools", [])}
        if "deliver_chart_group" in functions:
            assert "axes" in functions["deliver_chart_group"]["parameters"]["properties"]
