"""Deterministic HTTP/E2E fixture; the real model uses the separate live gate."""
import argparse
import json
from pathlib import Path
import sys
import time
from types import ModuleType

if sys.platform != "win32":
    for name in ("win32api", "win32con", "win32job"):
        sys.modules[name] = ModuleType(name)
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "packages/core/tests"))
from fixtures.fake_provider import FakeProvider
from yunyi_core import discovery, discovery_datasets, service
from local_fixture_network import install as protect_local_fixture
from yunyi_core.__main__ import main
from yunyi_core.agent import runtime
from yunyi_core.storage import Store, save_setting

parser = argparse.ArgumentParser()
parser.add_argument("--data-dir", required=True, type=Path)
path = parser.parse_args().data_dir.resolve()
assert path.parent.name.startswith("yunyi-delivery-")
protect_local_fixture()
discovery.FEEDS = ()

class FixtureVault:
    def __init__(self, _):
        pass

    def get(self, key):
        return "fixture-not-a-secret" if key == "visual-workspace" else None


def gate(filename, output):
    def unlock(_):
        end = time.monotonic() + 12
        while not (path / filename).exists() and time.monotonic() < end:
            time.sleep(.025)
        assert (path / filename).exists(), filename
        return output
    return unlock


URL = "https://api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD?date=2020:2022&format=json"


async def read_fixture_indicators(url):
    assert url == URL
    return {"url": url, "title": "世界银行公开原始观测", "content": "\n".join(
        f"GDP (current US$) [NY.GDP.MKTP.CD] | CHN {year}: {value}"
        for year, value in [(2020,100), (2021,120), (2022,132)]
    )}


discovery_datasets.read_public_indicator = read_fixture_indicators


steps = [
    {"kind": "tool", "name": "plan_visual_workspace", "args": {
        "titles": ["营收", "净利润"], "opening": "目前可核对的是营收。",
    }},
    gate("show-revenue", {"kind": "tool", "name": "deliver_visual", "args": {
        "title": "营收", "layout": {
            "type": "chart", "kind": "bar", "title": "营收",
            "x": {"label": "年度"}, "y": {"label": "营收", "unit": "亿元"}, "categories": ["2023", "2024"],
            "series": [{"label": "样例", "values": [5, 7]}],
        },
    }}),
    gate("finish-answer", {"kind": "text", "text": "核对完成：营收由五增至七，尚无净利润数据。"}),
    {"kind": "tool", "name": "web_fetch", "args": {"url": URL}},
    {"kind": "tool", "name": "deliver_chart_group", "args": {
        "summary": "据已核验来源。",
        "axes": [{"key":"levels","label":"年份","categories":["2020","2021","2022"]},
                 {"key":"growth","label":"年份","categories":["2021","2022"]}],
        "charts": [{"title":"样例营收","kind":"bar","unit":"美元","axis":"levels"},
                   {"title":"样例同比","kind":"line","unit":"%","axis":"growth"}],
    }},
]

service.Vault = FixtureVault
if sys.platform != "win32":
    from pydantic_ai.capabilities import LocalWorkspace
    runtime.WindowsWorkspace = LocalWorkspace
with FakeProvider("openai", steps, concurrent_steps=True) as provider:
    with Store(path).connect() as db:
        db.execute("INSERT INTO provider VALUES (?,?,?,?,?)", (
            "visual-workspace", "流式图表验收", "openai", provider.base_url,
            json.dumps([{"id": "fake", "context_window": 262144}]),
        ))
        save_setting(db, "model", {"id": "visual-workspace", "model": "fake"})
    sys.argv = [sys.argv[0], "--data-dir", str(path)]
    main()
