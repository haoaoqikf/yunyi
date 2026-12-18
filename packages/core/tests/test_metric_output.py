from types import SimpleNamespace

import pytest
from pydantic_ai import ModelRetry

from support import harness
from yunyi_core.agent.metrics import metric_output, public_metric_source, requested_operations

SOURCE = "https://api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD?date=2020:2022&format=json"
GROWTH_INDICATOR = "NY.GDP.MKTP.KD.ZG"
GROWTH_SOURCE = SOURCE.replace("NY.GDP.MKTP.CD", GROWTH_INDICATOR)
GROWTH_CONTENT = "\n".join(
    f"GDP growth (annual %) [{GROWTH_INDICATOR}] | CHN {point}: {value}"
    for point, value in [(2020, "2.24"), (2021, "8.45"), (2022, "-0.50")]
)


def test_public_metric_is_read_only_and_has_exact_original_observations():
    assert public_metric_source(f"真实读取\n{SOURCE}") == (SOURCE,)
    assert not public_metric_source(SOURCE.replace("api.worldbank.org", "example.com"))
    assert requested_operations("解释同比和季度环比") == {"yoy", "qoq"}
    fetch = {"url": SOURCE, "content": "\n".join([
        "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2021: 10000",
        "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2022: 10063",
    ])}
    loaded = {}
    tool = metric_output(SimpleNamespace(public_series=loaded), (SOURCE,), {"yoy"}).output
    with pytest.raises(ModelRetry, match="没有成功取得"):
        tool("yoy", "2022", [SOURCE])
    loaded[SOURCE] = fetch
    with pytest.raises(ModelRetry, match="指定"):
        tool("yoy", "2022", ["https://example.com"])
    with pytest.raises(ModelRetry, match="指定"):
        tool("share", "2022", [SOURCE])
    result = tool("yoy", "2022", [SOURCE])
    assert "**0.63%**" in result
    assert f"· 2021](<{SOURCE}>)：10000 USD" in result
    assert f"· 2022](<{SOURCE}>)：10063 USD" in result
    missing = tool("yoy", "2021", [SOURCE])
    assert "缺少所需期间的原值" in missing
    assert "**0.00" not in missing


def test_public_metric_sum_does_not_double_count_same_observation_via_alias_urls():
    alternative = SOURCE.replace("?date=2020:2022&format=json", "/?format=json&date=2021:2022")
    usa = SOURCE.replace("/CHN/", "/USA/")
    loaded = {
        SOURCE: {"url": SOURCE, "content": "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2022: 10063"},
        alternative: {"url": alternative, "content": "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2022: 10063"},
        usa: {"url": usa, "content": "GDP (current US$) [NY.GDP.MKTP.CD] | USA 2022: 22000"},
    }
    sources = public_metric_source(f"合计\n{SOURCE}\n{alternative}\n{usa}")
    assert sources == (SOURCE, alternative, usa)
    tool = metric_output(SimpleNamespace(public_series=loaded), sources, {"sum"}).output
    with pytest.raises(ModelRetry, match="同一个国家与指标"):
        tool("sum", "2022", [SOURCE, alternative])
    result = tool("sum", "2022", [SOURCE, usa])
    assert "**32063.00 USD**" in result
    assert "CHN:NY.GDP.MKTP.CD" in result and "USA:NY.GDP.MKTP.CD" in result


@pytest.mark.parametrize(("year", "expected"), [("2020", "2.24"), ("2021", "8.45"), ("2022", "-0.50")])
def test_official_annual_growth_keeps_its_published_value_in_text(tmp_path, vault, monkeypatch, year, expected):
    from yunyi_core import discovery_datasets

    source = GROWTH_SOURCE
    reads = []

    async def read_public_indicator(url):
        reads.append(url)
        return {"url": url, "title": "世界银行公开原始观测", "content": GROWTH_CONTENT}

    monkeypatch.setattr(discovery_datasets, "read_public_indicator", read_public_indicator)
    steps = [
        {"kind": "tool", "name": "web_fetch", "args": {"url": source}},
        {"kind": "tool", "name": "deliver_metric",
         "args": {"operation": "yoy", "period": year, "sources": [source], "precision": 2}},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _):
        app.discovery.changed = lambda: None
        app.send(f"只用下方官方 GDP 年增长率，告诉我 {year} 年的同比是多少。\n{source}")
        answer = app.timeline()["messages"][-1]["body"]
        assert f"**{expected}%**" in answer, answer
        assert "官方公布值" in answer
        assert f"· {year}](<{source}>)" in answer
        assert reads == [source]


@pytest.mark.parametrize("question_text", [
    "计算已发表的增长率 的 同比变化",
    "同比增速比去年高多少个百分点",
])
def test_growth_rate_transform_is_not_answered_with_the_direct_published_value(question_text):
    loaded = {GROWTH_SOURCE: {"url": GROWTH_SOURCE, "content": GROWTH_CONTENT}}
    tool = metric_output(SimpleNamespace(public_series=loaded), (GROWTH_SOURCE,), {"yoy"},
                         request=question_text).output
    with pytest.raises(ModelRetry, match="二次变化或百分点"):
        tool("yoy", "2021", [GROWTH_SOURCE])


@pytest.mark.parametrize("suffix, model_precision, expected", [
    ("，保留四位小数", None, "0.6345"),
    ("，小数点后保留5位", 1, "0.63450"),
    ("，四舍五入到零位", 6, "1"),
    ("", 3, "0.635"),
])
def test_metric_respects_explicit_decimal_places_when_model_forgets_or_guesses(
        tmp_path, vault, monkeypatch, suffix, model_precision, expected):
    from yunyi_core import discovery_datasets
    from yunyi_core.service import Service

    lines = [
        "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2021: 10000000",
        "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2022: 10063450",
    ]
    reads = []

    async def read_public_indicator(url):
        reads.append(url)
        return {"url": url, "title": "世界银行公开原始观测", "content": "\n".join(lines)}

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    monkeypatch.setattr(discovery_datasets, "read_public_indicator", read_public_indicator)
    args = {"operation": "yoy", "period": "2022", "sources": [SOURCE]}
    if model_precision is not None:
        args["precision"] = model_precision
    steps = [
        {"kind": "tool", "name": "web_fetch", "args": {"url": SOURCE}},
        {"kind": "tool", "name": "deliver_metric", "args": args},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _):
        app.discovery.changed = lambda: None
        sent = app.handlers["chat.send"](text=f"告诉我 2022 年 GDP 同比{suffix}。\n{SOURCE}")["id"]
        answer = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent)["body"]
        assert f"**{expected}%**" in answer, answer
        assert "10063450 USD" in answer and "10000000 USD" in answer
        assert reads == [SOURCE]


def test_metric_refuses_to_guess_between_conflicting_decimal_places():
    loaded = {GROWTH_SOURCE: {"url": GROWTH_SOURCE, "content": GROWTH_CONTENT}}
    tool = metric_output(SimpleNamespace(public_series=loaded), (GROWTH_SOURCE,), {"yoy"},
                         request="同比保留两位小数，也要保留四位小数。").output
    with pytest.raises(ModelRetry, match="小数位要求冲突"):
        tool("yoy", "2021", [GROWTH_SOURCE])


def test_official_consumer_inflation_is_not_a_percentage_change_of_a_percentage(tmp_path, vault, monkeypatch):
    from yunyi_core import discovery_datasets
    from yunyi_core.service import Service

    source = SOURCE.replace("NY.GDP.MKTP.CD", "FP.CPI.TOTL.ZG")
    reads = []
    content = "\n".join(
        f"Inflation, consumer prices (annual %) [FP.CPI.TOTL.ZG] | CHN {year}: {value}"
        for year, value in [(2020, "1"), (2021, "2"), (2022, "4")]
    )

    async def read_public_indicator(url):
        reads.append(url)
        return {"url": url, "title": "世界银行公开原始观测", "content": content}

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    monkeypatch.setattr(discovery_datasets, "read_public_indicator", read_public_indicator)
    steps = [
        {"kind": "tool", "name": "web_fetch", "args": {"url": source}},
        {"kind": "tool", "name": "deliver_metric",
         "args": {"operation": "yoy", "period": "2022", "sources": [source], "precision": 2}},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _):
        app.discovery.changed = lambda: None
        app.send(f"只用下方世界银行数据，告诉我 2022 年消费者通胀同比是多少，保留两位。\n{source}")
        answer = app.timeline()["messages"][-1]["body"]
        assert "**4.00%**" in answer, answer
        assert "官方公布值" in answer
        assert f"· 2022](<{source}>)" in answer
        assert reads == [source]
