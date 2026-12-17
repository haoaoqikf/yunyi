from types import SimpleNamespace

import pytest
from pydantic_ai import ModelRetry

from yunyi_core.agent.metrics import metric_output, public_metric_source, requested_operations

SOURCE = "https://api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD?date=2020:2022&format=json"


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
