"""Deterministic HTTP/E2E fixture; the real model uses the separate live gate."""
import argparse
import json
import re
from pathlib import Path
import sys
import time
from types import ModuleType

if sys.platform != "win32":
    for name in ("win32api", "win32con", "win32job"):
        sys.modules[name] = ModuleType(name)
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "packages/core/tests"))
from fixtures.fake_provider import FakeProvider
from html_escape_fixture import html_escape_step
from balance_fixture import layout_balance_probe
from semantic_page_fixture import cross_device_probe
from spatial_canvas_fixture import spatial_canvas_probes
from report_balance_fixture import report_balance_probes
from default_page_fixture import chapter_page_probe, default_page_probe, progressive_page_probe, seven_text_page_probe, text_axes_probe
from spatial_composition_fixture import answer_document_probes, cognitive_composition_probes, skeleton_probes, spatial_composition_probes, viewport_focus_probe
from yunyi_core import discovery, discovery_datasets, service
from local_fixture_network import install as protect_local_fixture
from yunyi_core.__main__ import main
from yunyi_core.agent import runtime, web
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
RECHECK_OK = "https://good.example/report"
RECHECK_LATE = "https://late.example/report"
fixture_web_fetch = web.web_fetch
recheck_requests = []

async def recheck_fixture_fetch(url):
    if url not in (RECHECK_OK, RECHECK_LATE):
        return await fixture_web_fetch(url)
    recheck_requests.append(url)
    if url == RECHECK_LATE and recheck_requests.count(url) == 1:
        raise web.PublicFetchFailed("模拟首次读取超时", "timeout")
    return {"url":url, "title":"核对资料", "content":("补读公开样本：记录为 108。"
        if url == RECHECK_LATE else "已核对公开样本：记录为 70。")}

web.web_fetch = recheck_fixture_fetch


def progressive_composable_panel():
    years = {"name": "years", "kind": "number", "label": "投资年限",
             "default": 50, "min": 1, "max": 50, "step": 1, "unit": "年"}
    chart = {"type": "chart", "kind": "line", "title": "比较两条曲线",
             "x": {"label": "年限", "unit": "年"}, "y": {"label": "期末金额", "unit": "元"},
             "series": [{"label": label, "values": {"each": "year", "from": 0,
                 "to": {"expr": "years"}, "step": 1, "expr": f"100000 * {factor} ^ year"}}
                         for label, factor in (("8%", 1.08), ("10%", 1.10))]}
    slider = {"type": "slider", "bind": "years"}
    metric = {"type": "metric", "label": "期末差额", "tone": "hero",
              "format": {"style": "number", "digits": 2}, "unit": "元",
              "value": {"expr": "100000 * (1.10 ^ years - 1.08 ^ years)"}}
    wire = lambda item: json.dumps(item, ensure_ascii=False, separators=(",", ":"))
    panel = {"type": "panel", "title": "固定收益率对照", "state": [years], "computed": []}
    prefix = '{"body":"相同本金下，年限越长，差距越大。","component":' + wire(panel)[:-1]
    prefix += ',"layout":{"type":"vstack","children":[{"type":"row","share":8,"children":['
    group = '{"type":"group","title":"差额与年限","surface":"light","children":['
    later = wire(metric) + ']}]}' + ',' + wire({"type":"text", "text":"按恒定收益率估算。", "role":"caption"}) + ']}}}'
    phases = ("composition-slider", "composition-fill", "composition-finish")
    return {"kind": "gated_text", "fragments": [prefix + wire(chart) + ',', group + wire(slider) + ',', later],
            "await_advance": lambda index: gate(phases[index - 1], True)(index)}


def progressive_batch(focused=False):
    """Physically withhold tool argument bytes until the browser checks each phase."""
    names = ("装配量", "缺陷数", "抽检量")
    authored = {
        "summary": "离线设备验收：装配量增加。",
        "axes": [{"key": "q", "label": "季度", "categories": ["Q1", "Q2"]}],
        "sections": [{"heading": "装配趋势", "figures": [names[0]], "layout": "lead", "takeaway": "装配增加"},
                     {"heading": "质量观测", "figures": list(names[1:]), "layout": "pair"}],
    }
    phase_prefix = "batch-focus" if focused else "batch"
    if focused:
        authored["sections"] = [{
            "heading":"同一组证据", "skeleton":"focus", "figures":list(names),
            "takeaway":"产量增长，缺陷数减少。", "note":"缺陷率还需核对抽检口径。",
            "explanation":"## 后续分析\n\n把良率与独立抽检结果分开核对。"
        }]
    chart_objects = [json.dumps({"title": name, "kind": "bar", "unit": "件", "axis": "q",
                                "series": [{"label": name, "values": values}]}, ensure_ascii=False)
                     for name, values in zip(names, [[12, 18], [7, 5], [18, 25]])]
    prefix = json.dumps(authored, ensure_ascii=False)[:-1] + ', "charts": ['
    phases = tuple(f"{phase_prefix}-{step}" for step in ("finish-first-object", "send-later-objects", "finish-tool"))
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
     '\n\n## 利润和现金流\n\n<!-- yunyi-figures: {"figures":["净利润","经营现金流"],"layout":"compare","context":"同一财季，各图保留独立刻度。","insights":{"净利润":"利润连续四季走高。","经营现金流":"经营现金流增至 60 亿元。"}} -->\n\n详细解读：继续核对收入结构、成本及现金流的变动来源；这段解释与图组相连，但不占据并排图的绘图区。' },
    {"kind":"tool","name":"deliver_visual","args":{
        "title":"两个备份方案","layout":{"type":"row","children":[
            {"type":"group","title":"本地备份","children":[{"type":"text","text":"恢复快","role":"headline"},{"type":"text","text":"适合频繁回滚。"},{"type":"text","text":"备份盘与主机一起损坏时无法恢复。","role":"caption","tone":"warning"}]},
            {"type":"group","title":"异地备份","children":[{"type":"text","text":"设备损坏时仍能恢复。"},{"type":"text","text":"口径：备份不与原设备同址。","role":"caption"}]},
        ]},
    }},
    {"kind":"text","text":"按恢复速度与故障范围选择。"},
]

comparison_steps = [
    *[{"kind":"tool","name":"deliver_visual","args":{
        "title": title, "report": True, "layout": {
            "type": "chart", "kind": "bar", "title": title, "x":{"label":"指标"},
            "y":{"label":"金额","unit":"亿元"}, "categories": categories,
            "series": [{"label":"样例甲 2026Q3","values":a},{"label":"样例乙 2025Q3","values":b}],
        },
    }} for title, categories, a, b in [
        ("盈利表现", ["营业利润","归母净利"], [27.91,44], [16.24,7.87]),
        ("投入与现金流", ["资本开支","自由现金流"], [195.9,None], [154.1,33]),
    ]],
    {"kind":"text","text":"## 两家公司资本开支均高于营业利润\n\n样例乙现金流为正；样例甲的自由现金流未披露。\n\n## 盈利与投入对照\n\n"
     '<!-- yunyi-figures: {"figures":["盈利表现","投入与现金流"],"layout":"compare","context":"财季不同，仅作量级参照","insights":{"盈利表现":"样例甲归母净利高于营业利润，样例乙相反。","投入与现金流":"样例乙自由现金流为 33 亿元；样例甲留空。"}} -->'
     "\n\n**详细分析**：盈利指标的差异需要结合非经营项目核对。两家公司的投入不可仅凭图中单季金额比较效率。"
     "\n\n口径与来源：版式验收样例。两张图分别保留自己的纵轴刻度。"},
]


semantic_steps = [
    *[{"kind":"tool","name":"deliver_visual","args":{
        "title": title, "report": True, "layout": {
            "type":"chart", "kind":"bar", "title":title, "x":{"label":"季度"},
            "y":{"label":"金额","unit":"亿元"}, "categories":["一季度","二季度","三季度"],
            "series":[{"label":title,"values":values}],
        },
    }} for title, values in [("核心营收", [100,150,170]),("净利对照",[2,3,5]),("现金对照",[1,4,8])]],
    {"kind":"text", "text":"## 三个指标各自增长\n\n"
     '<!-- yunyi-figures: {"figures":["核心营收","净利对照","现金对照"],"relation":"overview","insights":{"核心营收":"第三季度营收为 170 亿元。"}} -->'
     "\n\n这三个指标使用同一财年。逐项分析放在图组之后。"},
]


support_steps = [
    semantic_steps[0],
    {"kind":"tool","name":"deliver_visual","args":{
        "title":"季度原表","report":True,
        "layout":{"type":"table","title":"季度原表","columns":["季度","营收"],
                  "rows":[["一季度","100"],["二季度","150"],["三季度","170"]]},
    }},
    {"kind":"text", "text":"## 营收与核对表\n\n"
     '<!-- yunyi-figures: {"figures":["核心营收","季度原表"],"relation":"support","share":7} -->'
     "\n\n这里保留完整的经营分析。"},
]


def quarterly_steps(count):
    charts = [
        ("单季营业收入", "bar", "亿元", [150, 195, 221], "blue"),
        ("单季归母净利润", "bar", "亿元", [4, 8, 10], "teal"),
        ("单季毛利率", "line", "%", [17, 19, 18], "purple"),
        ("季度销量与海外销量", "bar", "万辆", [41, 54, 63], "blue"),
    ]
    steps = []
    for title, kind, unit, values, palette in charts[:count]:
        series = [{"label": title, "values": values}]
        if title == "季度销量与海外销量":
            series.append({"label": "海外销量", "values": [8, 13, 15]})
        steps.append({"kind": "tool", "name": "deliver_visual", "args": {
            "title": title, "layout": {
                "type": "chart", "kind": kind, "title": title, "x": {"label": "季度"},
                "y": {"label": title, "unit": unit}, "categories": ["2026Q1", "2026Q2", "2026Q3"],
                "series": series, "appearance": {"palette": palette},
            },
        }})
    summary = "示例公司营收与利润逐季增长，第三季度毛利率略有回落。"
    if count == 3:
        summary += "\n\n|指标|单位|第一季|第二季|第三季|\n|---|---|---|---|---|\n|营收|亿元|150|195|221|"
    return [*steps, {"kind": "text", "text": summary}]


quarterly_three, quarterly_four = quarterly_steps(3), quarterly_steps(4)


def semantic_comparison():
    plots = [
        ("甲公司营收", "营收", "亿元", [10, 20, 30]),
        ("乙公司营收", "营收", "亿元", [60, 80, 100]),
        ("现金流", "经营现金流", "亿元", [9, 11, 16]),
        ("净利率", "净利率", "%", [4, 5, 6]),
    ]
    out = []
    for title, metric, unit, values in plots:
        out.append({"kind":"tool","name":"deliver_visual","args":{
            "title":title, "report":True, "layout":{"type":"chart","kind":"bar",
                "x":{"label":"财季"}, "y":{"label":title if metric == "营收" else metric,"unit":unit}, "select":"point",
                "categories":["Q1","Q2","Q3"], "series":[{"label":title,"values":values}]}}})
    def anchor(figures, relation, **extra):
        return "<!-- yunyi-figures: " + json.dumps(
            {"figures":figures,"relation":relation,**extra}, ensure_ascii=False) + " -->"
    out.append({"kind":"text","text":"示例结论：两家公司营收均增长。"
        + "\n\n## 同指标比较\n\n" + anchor(["甲公司营收","乙公司营收"],"compare",context="同一财季、同一营收口径。")
        + "\n\n## 现金流解读\n\n" + anchor(["现金流"],"explain",takeaway="现金流逐期改善。")
        + "\n\n完整分析：回款周期和采购节奏仍需结合原表核对。"
        + "\n\n## 其他口径\n\n" + anchor(["净利率"],"sequence")
        + "\n\n净利率是百分比，应沿本节单独阅读。"})
    return out



def region_density_probe():
    from yunyi_core.agent.visual_delivery import ChartNarrativeSection, chart_narrative
    titles = ["超长收入渠道名称", "简短分区对比"]
    names = ["华东地区线上零售渠道及多层级合作伙伴", "华北地区线下门店渠道及多层级经销网络"]
    section = ChartNarrativeSection(heading="渠道对比", skeleton="comparison", figures=titles,
                                    explanation="## 后续核对\n\n按统一统计区间阅读。")
    return [{
        "kind":"tool","name":"deliver_visual","args":{
            "title":title,"report":True,"layout":{"type":"chart","kind":"bar","horizontal":True,
                "x":{"label":"渠道"},"y":{"label":"样本","unit":"件"},"categories":categories,
                "series":[{"label":"样本","values":[12,18]}]},
        },
    } for title,categories in zip(titles,[names,["区域一","区域二"]])] + [
        {"kind":"text","text":chart_narrative("渠道样本有差异。",[section],titles)},
    ]

def batch_response(request):
    messages = request["messages"]
    last = messages[-1] if messages else {}
    content = last.get("content")
    if request.get("stream"):
        matching = next((i for i in reversed(range(len(messages))) if messages[i].get("role") == "user"), None)
        if matching is not None:
            request_text = str(messages[matching].get("content", ""))
            if "请根据当前面板选定的条件和参数继续分析。" in request_text:
                assert re.search(r'"companies"\s*:\s*\[1\]', request_text), "missing filtered focus"
                return {"kind":"text","text":"已收到当前选定的条件。"}
            semantic_mode = max(("新","旧","图"),key=lambda mode: request_text.rfind(f"跨端语义{mode}协议验收"))
            if f"跨端语义{semantic_mode}协议验收" in request_text:
                return cross_device_probe(semantic_mode)
            balance_modes = ("整页","显式","隐式","网格","对照")
            mode = max(balance_modes,key=lambda value: request_text.rfind("二维构图"+value+"验收"))
            if "二维构图"+mode+"验收" in request_text:
                outputs=layout_balance_probe(mode)
                delivered=sum(m.get("role")=="tool" for m in messages[matching+1:])
                return outputs[min(delivered,len(outputs)-1)]
            content_case = max(("统一内容短表验收", "统一内容宽表验收", "统一内容图片验收", "统一内容纯文验收"),
                               key=lambda phrase: request_text.rfind(phrase))
            if content_case == "统一内容短表验收" and content_case in request_text:
                return {"kind":"text","text":(
                    "示例结论：四个版本存在不同表现。\n\n"
                    "| 指标 | 版本 A | 版本 B | 版本 C | 版本 D |\n| --- | --- | --- | --- | --- |\n"
                    "| FrontierCode 2.0 | 57.6% | 47.3% | 52.1% | 42.2% |\n"
                    "| Terminal-Bench 4.1 | 73.0% | 69.2% | 67.9% | 68.8% |\n"
                    "| 智能指数 | 65 | 55 | 59 | 52 |\n\n"
                    "**比较解读：** A 的第一项比 B 高 10.3 个百分点；第二项的差距较小。"
                    "报告使用固定演示数字，所有列均为相同指标口径。\n\n"
                    "来源：[演示来源](https://example.test/source)")}
            if content_case == "统一内容宽表验收" and content_case in request_text:
                columns = ["地区与渠道", *[f"详细指标 {i}" for i in range(1, 12)]]
                values = ["华东地区线上及线下渠道", *[str(i) + " 项，说明字段保留全部内容" for i in range(1, 12)]]
                table = "\n".join("| " + " | ".join(row) + " |" for row in (columns, ["---"] * len(columns), values))
                return {"kind":"text","text":"宽表说明。\n\n" + table + "\n\n核对完整字段。"}
            if content_case == "统一内容图片验收" and content_case in request_text:
                match = re.search(r"resource:[0-9a-f-]{36}/[1-9][0-9]*", request_text)
                assert match, "missing registered image"
                return {"kind":"text","text":f"厂房示意。\n\n![示例厂房][factory]\n\n**图文说明：** 此为离线合成的厂房示例，展示建筑轮廓。\n\n[factory]: {match.group(0)}"}
            if content_case == "统一内容纯文验收" and content_case in request_text:
                return {"kind":"text","text":"这是普通连续阅读，不包含可视化组件。"}
            terminal_case = max(("时间线布局隔离复现", "时间线布局对照实验", "时间线布局线性声明", "时间线布局章节卡声明"),
                                key=lambda phrase: request_text.rfind(phrase))
            if terminal_case in request_text:
                body = ("现有材料说明：这是使用虚构数据的离线测试。\n\n"
                    "**一、时间点核对**\n\n" + "第一阶段的记录明确了项目的初始日期，后续安排仍然需要根据新的材料核实。这里保留详细说明与结论，以复现长文阅读区域。" * 5
                    + "\n\n**二、原话上下文**\n\n" + "第二阶段需要核对证据和结论是否一致，同时关注相关信息之间的关系以及来源的可靠程度。" * 5
                    + "\n\n**三、对时间表结论的更新**\n\n" + "第三阶段仍需根据实际情况核实后续时间，来源的详细分析和解释保留完整。" * 4 + "\n\n来源：隔离演示材料。")
                component = {"type":"panel","title":"离线项目时间线","layout":{"type":"timeline","items":[{"time":f"2026-0{i}-01","label":f"阶段 {i}","detail":"独立模拟记录，需要保留完整信息"} for i in range(1,6)]}}
                data={"body":body,"component":component}
                if terminal_case == "时间线布局对照实验":
                    data["body"]='<!-- yunyi-page: {"regions":[{"kind":"main","items":["t0","v1"],"share":7}]} -->\n\n'+body
                if terminal_case == "时间线布局线性声明":
                    data["body"]='<!-- yunyi-page: {"regions":[{"kind":"flow","items":["t0"]},{"kind":"flow","items":["v1"]}]} -->\n\n'+body
                if terminal_case == "时间线布局章节卡声明":
                    chart_anchor = '<!-- yunyi-figures: {"figures":["离线项目时间线"],"layout":"wide"} -->'
                    body = body.replace("**一、时间点核对**", "## 里程碑\n\n" + chart_anchor + "\n\n## 一、时间点核对")
                    body = body.replace("**二、原话上下文**", "## 二、原话上下文").replace("**三、对时间表结论的更新**", "## 三、对时间表结论的更新")
                    data["body"] = '<!-- yunyi-page: {"regions":[{"kind":"flow","items":["t0"]},{"kind":"cards","items":["t1","t2","t3","t4"]}]} -->\n\n'+body
                return {"kind":"text","text":json.dumps(data,ensure_ascii=False)}
            if "交互组件隔离验收" in request_text:
                from native_controls_fixture import panel
                return {"kind":"text","text":json.dumps({"body":"离线样例：调整条件即可筛选。","component":panel()},ensure_ascii=False)}
            if "HTML逃生舱隔离验收" in request_text:
                return html_escape_step(messages, matching)
            if "原生媒体组合验收" in request_text:
                match = re.search(r"resource:[0-9a-f-]{36}/[1-9][0-9]*", request_text)
                assert match, "missing exact image attachment reference"
                delivered = sum(m.get("role") == "tool" for m in messages[matching+1:])
                if delivered:
                    return {"kind":"text","text":"以上使用本轮提供的样例素材。"}
                return {"kind":"tool","name":"deliver_visual","args":{"title":"样例工厂","layout":{
                    "type":"row","share":7,"children":[
                        {"type":"image","resource":match.group(0),"alt":"样例厂房插图","aspect":"landscape","fit":"contain","caption":"离线合成示意"},
                        {"type":"group","title":"生产环节","surface":"card","children":[
                            {"type":"row","children":[
                                {"type":"icon","name":"factory","size":"xl","tone":"accent","label":"生产"},
                                {"type":"text","role":"title","text":"制造与交付"}]},
                            {"type":"text","text":"图示与产量均为合成样例。"},
                            {"type":"chart","kind":"bar","title":"样例产量","x":{"label":"时段"},"y":{"label":"产量","unit":"件"},"categories":["甲","乙","丙"],"series":[{"label":"产量","values":[10,15,20]}]},
                            {"type":"image","resource":"resource:11111111-1111-4111-8111-111111111111/1","alt":"缺失图片"},
                        ]},
                    ]
                }}}
            # Context can include an earlier case inside the same user field.
            probes = (
                ("交互组合流式验收", [progressive_composable_panel()]),
                *spatial_canvas_probes(),
                *spatial_composition_probes(),
                *skeleton_probes(),
                *viewport_focus_probe(),
                *cognitive_composition_probes(),
                *answer_document_probes(),
                ("文字四维验收", text_axes_probe()),
                ("视觉语义验收", [chapter_page_probe(styled=True)]),
                ("整页客流验收", [chapter_page_probe()]),
                ("默认整页隔离样例", [default_page_probe()]),
                ("默认整页模型样例", [default_page_probe("model")]),
                ("默认整页损坏样例", [default_page_probe("invalid")]),
                ("默认整页七张文字卡", [seven_text_page_probe()]),
                ("默认整页流式样例", [progressive_page_probe(lambda index: gate(f"default-page-{index}", True)(index))]),
                *report_balance_probes(),
                ("区域长标签回归", region_density_probe()),
                ("作品卡过宽验收", [
                    {"kind":"tool", "name":"create_web_artifact", "args":{
                        "name":"复利效应.html", "inline_visual":True,
                        "html":'<html lang="zh"><head><title>复利效应</title></head><body><main style="width:1450px"><h1>复利效应</h1><label>年化收益率<input type="range"></label></main></body></html>',
                    }},
                    {"kind":"text","text":"调节年化收益率，观察长期复利效果。"},
                ]),
                ("甲和丙相差多少？", [{"kind":"text","text":"甲和丙相差 20。"}]),
                ("语义排版验收：同口径与解释", semantic_comparison()),
                ("补读验收来源", [{"kind":"text","text":
                    f"初始核对：样本数值为 70。来源：<{RECHECK_OK}>。另一份尚未读到。"}]),
                ("季度排版验收三图", quarterly_three),
                ("季度排版验收四图", quarterly_four),
                ("排版验收：趋势与原表", support_steps),
                ("排版验收：主模块和双辅模块", semantic_steps),
                ("版式回归：读一下样例甲", comparison_steps),
            )
            index, steps_for_case = max(
                ((request_text.rfind(phrase), cases) for phrase, cases in probes),
                key=lambda row: row[0],
            )
            if index >= 0:
                delivered = sum(m.get("role") == "tool" for m in messages[matching+1:])
                return steps_for_case[min(delivered, len(steps_for_case)-1)]
    if request.get("stream") and last.get("role") == "user" and isinstance(content, str) and "用虚构材料做设备分析" in content:
        assert any(tool.get("function", {}).get("name") == "deliver_chart_group" for tool in request.get("tools", []))
        return progressive_batch(focused="全页区域流式" in content)
    return None

service.Vault = FixtureVault
if sys.platform != "win32":
    from pydantic_ai.capabilities import LocalWorkspace
    runtime.WindowsWorkspace = LocalWorkspace
with FakeProvider("openai", steps, concurrent_steps=True, extra_response=batch_response) as provider:
    with Store(path).connect() as db:
        db.execute("INSERT INTO provider VALUES (?,?,?,?,?)", (
            "visual-workspace", "流式图表验收", "openai", provider.base_url,
            json.dumps([{"id": "fake", "context_window": 262144, "image_input": "supported"}]),
        ))
        save_setting(db, "model", {"id": "visual-workspace", "model": "fake"})
    sys.argv = [sys.argv[0], "--data-dir", str(path)]
    main()
