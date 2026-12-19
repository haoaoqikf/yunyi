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

def progressive_batch():
    """Physically withhold tool argument bytes until the browser checks each phase."""
    names = ("装配量", "缺陷数", "抽检量")
    authored = {
        "summary": "离线设备验收：装配量增加。",
        "axes": [{"key": "q", "label": "季度", "categories": ["Q1", "Q2"]}],
        "sections": [{"heading": "装配趋势", "figures": [names[0]], "layout": "lead", "takeaway": "装配增加"},
                     {"heading": "质量观测", "figures": list(names[1:]), "layout": "pair"}],
    }
    chart_objects = [json.dumps({"title": name, "kind": "bar", "unit": "件", "axis": "q",
                                "series": [{"label": name, "values": values}]}, ensure_ascii=False)
                     for name, values in zip(names, [[12, 18], [7, 5], [18, 25]])]
    prefix = json.dumps(authored, ensure_ascii=False)[:-1] + ', "charts": ['
    phases = ("batch-finish-first-object", "batch-send-later-objects", "batch-finish-tool")
    return {"kind": "gated_tool", "name": "deliver_chart_group", "fragments": [
        prefix + chart_objects[0][:-1], "},", ",".join(chart_objects[1:]) + "]}",
    ], "await_advance": lambda index: gate(phases[index - 1], True)(index)}



steps = [
    {"kind": "text", "text": "## 什么是护城河？\n\n护城河是企业能长期维持、又难被复制的优势。\n\n例如，公司换掉一套每天都在用的软件，需要搬迁数据、重新培训员工、重做审批流程。即使新软件标价更低，迁移所花的时间和承担的风险，也会让团队更愿意留下。\n\n### 如何判断优势是否持久\n\n先看用户为什么留下，再看竞争对手能否用更低成本提供同样的价值。价格、留存和切换难度放在一起观察，才能知道这层优势是在变深，还是已经开始缩窄。"},
    {"kind": "tool", "name": "plan_visual_workspace", "args": {
        "titles": ["营收", "净利润", "经营现金流"], "opening": "目前可核对的是营收。",
    }},
    gate("show-revenue", {"kind": "tool", "name": "deliver_visual", "args": {
        "title": "营收", "layout": {
            "type": "chart", "kind": "bar", "title": "营收",
            "x": {"label": "季度"}, "y": {"label": "营收", "unit": "亿元"},
            "categories": ["2023Q3", "2023Q4", "2024Q2", "2024Q3", "2024Q4"], "appearance":{"palette":"blue"},
            "series": [{"label": "样例", "values": [5, 6, 7, 0, 9]}],
        },
    }}),
    gate("finish-answer", {"kind": "tool", "name": "deliver_visual", "args": {
        "title": "经营现金流", "layout": {
            "type": "chart", "kind": "line", "title": "经营现金流",
            "x": {"label": "季度"}, "y": {"label": "经营现金流", "unit": "亿元"},
            "categories": ["2023Q3", "2023Q4", "2024Q2", "2024Q3", "2024Q4"],
            "series": [{"label": "样例", "values": [1, 2, 4, 5, 6]}],
        },
    }}),
    {"kind": "text", "text": "核对完成：营收由五增至九，尚无净利润数据。"},
    {"kind": "tool", "name": "deliver_visual", "args": {
        "title": "产量", "report": True, "opening": "样例产量增加。", "layout": {
            "type": "chart", "kind": "bar", "title": "产量", "x": {"label": "周"}, "y": {"label": "产量"},
            "categories": ["第一周", "第二周"], "series": [{"label": "样例", "values": [3, 4]}],
        },
    }},
    gate("promote-answer", {"kind": "tool", "name": "deliver_visual", "args": {
        "title": "试验监测", "report": True, "comparison": {
            "axis": "周", "categories": ["第一周", "第二周"], "charts": [
                {"title": "耗水", "kind": "line", "unit": "升", "series": [{"label": "样例", "values": [9, 6]}]},
                {"title": "损耗", "kind": "bar", "unit": "%", "series": [{"label": "样例", "values": [4, 2]}]},
            ],
        },
    }}),
    {"kind": "text", "text": "## 试验结论\n\n样例产量增加。\n\n## 产量变化\n\n产量比第一周多。\n\n"
     '<!-- yunyi-figures: {"figures":["产量"]} -->\n\n## 其他观测\n\n耗水和损耗同步下降。\n\n'
     '<!-- yunyi-figures: {"figures":["耗水","损耗"]} -->' },
    {"kind": "tool", "name": "web_fetch", "args": {"url": URL}},
    {"kind": "tool", "name": "deliver_chart_group", "args": {
        "summary": "据已核验来源。",
        "axes": [{"key":"levels","label":"年份","categories":["2020","2021","2022"]},
                 {"key":"growth","label":"年份","categories":["2021","2022"]}],
        "charts": [{"title":"样例营收","kind":"bar","unit":"美元","axis":"levels"},
                   {"title":"样例同比","kind":"line","unit":"%","axis":"growth"}],
    }},
    *[{"kind":"tool","name":"deliver_visual","args":{
        "title": title, "layout":{
            "type":"chart","kind":kind,"title":title,"x":{"label":"季度"},
            "y":{"label":title,"unit":"亿元"},"categories":["Q1","Q2","Q3","Q4"],
            "series":[{"label":title,"values":values}], "appearance":{"palette":palette},
        },
    }} for title, kind, values, palette in [
        ("营收", "bar", [90,100,124,150], "blue"), ("净利润", "line", [15,19,25,30], "teal"),
        ("经营现金流", "line", [35,41,51,60], "purple"),
    ]],
    {"kind":"text", "text":"## Q4 营收环比增长 21%\n\n净利润和经营现金流也同步上升。示例数据。"
     '\n\n## 营收趋势\n\n<!-- yunyi-figures: {"figures":["营收"],"layout":"lead","takeaway":"150 亿元","note":"Q4 营收由上一季度的 124 亿元升至 150 亿元。"} -->'
     '\n\n## 利润和现金流\n\n<!-- yunyi-figures: {"figures":["净利润","经营现金流"],"layout":"compare","note":"Q4 净利润 30 亿元，经营现金流 60 亿元。各图保留独立刻度。"} -->' },
    {"kind":"tool","name":"deliver_visual","args":{
        "title":"两个备份方案","layout":{"type":"row","children":[
            {"type":"group","title":"本地备份","children":[{"type":"text","text":"恢复快","role":"headline"},{"type":"text","text":"适合频繁回滚。"},{"type":"text","text":"备份盘与主机一起损坏时无法恢复。","role":"caption","tone":"warning"}]},
            {"type":"group","title":"异地备份","children":[{"type":"text","text":"设备损坏时仍能恢复。"},{"type":"text","text":"口径：备份不与原设备同址。","role":"caption"}]},
        ]},
    }},
    {"kind":"text","text":"按恢复速度与故障范围选择。"},
]


def batch_response(request):
    messages = request["messages"]
    last = messages[-1] if messages else {}
    content = last.get("content")
    if request.get("stream") and last.get("role") == "user" and isinstance(content, str) and "用虚构材料做设备分析" in content:
        assert any(tool.get("function", {}).get("name") == "deliver_chart_group" for tool in request.get("tools", []))
        return progressive_batch()
    return None

service.Vault = FixtureVault
if sys.platform != "win32":
    from pydantic_ai.capabilities import LocalWorkspace
    runtime.WindowsWorkspace = LocalWorkspace
with FakeProvider("openai", steps, concurrent_steps=True, extra_response=batch_response) as provider:
    with Store(path).connect() as db:
        db.execute("INSERT INTO provider VALUES (?,?,?,?,?)", (
            "visual-workspace", "流式图表验收", "openai", provider.base_url,
            json.dumps([{"id": "fake", "context_window": 262144}]),
        ))
        save_setting(db, "model", {"id": "visual-workspace", "model": "fake"})
    sys.argv = [sys.argv[0], "--data-dir", str(path)]
    main()
