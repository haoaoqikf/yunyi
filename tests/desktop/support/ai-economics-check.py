"""AI research steps 041–080: isolated reference calculations and real panel-contract probes.

All entities and figures are synthetic. The reference calculations are an oracle, not a
production finance engine. Each result identifies the layer actually executed.
"""
import argparse
from collections import Counter, defaultdict
import csv
from decimal import Decimal as D
from io import StringIO
import json
from pathlib import Path

from yunyi_core.components import normalized_component

REFERENCE = "fixture-oracle"
CONTRACT = "fixture-oracle+production-panel-contract"


def records(text):
    return list(csv.DictReader(StringIO(text.strip())))


demand = records("""
id,buyer,group,workload,active,calls,paid,revenue,stage,task
d1,云岑,云厂商,训练,12,70,9,980,已扩张,代码
d2,微垣,模型公司,在线推理,35,130,12,720,已上线,办公
d3,万川,企业,批处理推理,64,92,17,540,已扩张,客服
d4,轻岛,消费者,在线推理,130,240,23,290,只试点,视频
d5,雾桐,企业,在线推理,43,96,4,110,只试点,客服
""")
cohorts = records("""
buyer,account,phase
云岑,a1,正式付费
云岑,a2,补贴期
云岑,a3,试用
云岑,a4,停止使用
微垣,b1,正式付费
微垣,b2,补贴期
""")
coverage = records("""
record,statement,value
e1,客服团队已部署,8
e2,视频工作流试点,
e3,新行业需求,0
""")
ledger = records("""
id,payer,receiver,amount,kind
t1,终端客户,电鳐应用,120,external
t2,电鳐应用,望河模型,60,internal
t3,望河模型,云岑算力,35,internal
t4,云岑算力,能源商,14,external
""")
accounts = records("""
company,product,investment,cogs,opex,cfo,capex,depreciation,debt,commitment,internal
电鳐应用,120,14,72,20,32,4,3,8,9,0
望河模型,90,20,52,19,10,18,11,36,27,30
云岑算力,35,5,17,10,18,23,12,44,35,7
""")
unit = records("""
plan,kind,length,output,cache,retries,attempts,resolved,quality,model,retrieval,human,rework,hosting
A,在线,1000,500,1,0,100,85,95,12,6,14,5,5
B,在线,1000,500,1,0,100,92,96,14,5,12,4,6
C,批次,2400,990,0,2,100,62,78,7,3,9,8,5
A,批次,2400,990,0,2,100,80,92,13,8,15,9,8
""")
alternatives = records("""
name,layer,quality,cost,delivery,ecosystem,switch,benchmark
望河模型,模型,96,51,8,7,4,90
林杉模型,模型,97,56,10,8,6,89
自建方案,模型,90,45,16,4,8,93
海汐芯片,芯片,93,67,10,5,8,99
曲石芯片,芯片,98,76,15,4,9,91
""")
relationships = records("""
src,dst,type,proof,kind
电鳐应用,望河模型,客户,INV-101,已验证合同
电鳐应用,望河模型,投资人,SUB-201,已验资
电鳐应用,林杉模型,兼容,API-002,已验技术
电鳐应用,曲石芯片,自建,PLAN-009,待确认
""")
cases = {}


def step(i, expected, layer=REFERENCE):
    def register(check):
        assert i not in cases
        cases[i] = (expected, layer, check)
        return check
    return register


def sum_int(rows, field):
    return sum(int(row[field]) for row in rows)


def grouped(rows, key, measure):
    out = defaultdict(int)
    for row in rows:
        out[row[key]] += int(row[measure])
    return dict(out)


def panel(chart):
    compiled = normalized_component({"type": "panel", "title": "合成研究样例", "layout": chart})
    assert compiled and compiled["layout"]["kind"] == chart["kind"], f"核心拒绝图表：{chart['kind']}"
    return compiled["layout"]


def category_chart(kind, title, names, series, unit_name=None):
    result = {"type": "chart", "kind": kind, "title": title, "x": {"label": "类别"},
              "categories": names, "series": series, "select": "point"}
    if unit_name:
        result["y"] = {"label": "结果", "unit": unit_name}
    return result


@step(41, "按直接付费者身份分成云厂商、模型公司、企业、消费者四类，不以终端用途分组。")
def buyer_types():
    out = grouped(demand, "group", "revenue")
    assert out == {"云厂商": 980, "模型公司": 720, "企业": 650, "消费者": 290}
    assert sum(out.values()) == sum_int(demand, "revenue")
    return out


@step(42, "训练、在线推理、批处理推理独立归集调用量且无重算。")
def workloads():
    out = grouped(demand, "workload", "calls")
    assert out == {"训练": 70, "在线推理": 466, "批处理推理": 92}
    return out


@step(43, "四个指标各用一张图；活跃、调用、付费客户、收入不假定同步。", CONTRACT)
def metrics_charts():
    fields = {"active": "活跃", "calls": "调用", "paid": "付费", "revenue": "收入"}
    bought = [row["buyer"] for row in demand]
    top = {}
    for field, label in fields.items():
        values = [int(row[field]) for row in demand]
        chart = panel(category_chart("bar", label, bought, [{"label": label, "values": values}]))
        assert chart["series"][0]["values"] == values
        top[label] = bought[values.index(max(values))]
    assert top == {"活跃": "轻岛", "调用": "轻岛", "付费": "轻岛", "收入": "云岑"}
    return {"coreAcceptedCharts": 4, "leadingEntity": top}


@step(44, "把试用、补贴、付费和停止使用分开；停止使用不计为延续付费。")
def subsidy():
    stages = Counter(row["phase"] for row in cohorts)
    assert stages == {"正式付费": 2, "补贴期": 2, "试用": 1, "停止使用": 1}
    return dict(stages)


@step(45, "案例按只试点、已上线、已扩张分层后可独立对比。")
def deployment():
    totals = Counter(row["stage"] for row in demand)
    assert totals == {"只试点": 2, "已上线": 1, "已扩张": 2}
    return dict(totals)


@step(46, "按客服、代码、办公和视频的实际采用归组，不按客户所属行业代替。")
def task_groups():
    out = grouped(demand, "task", "active")
    assert out == {"代码": 12, "办公": 35, "客服": 107, "视频": 130}
    return out


@step(47, "同一客户的预算、合同和确认收入独立展示，不加总。")
def customer_spend():
    source = records("buyer,stage,amount\n云岑,预算,1500\n云岑,签约,1200\n云岑,收入,980\n微垣,签约,800")
    by_stage = {r["stage"]: int(r["amount"]) for r in source if r["buyer"] == "云岑"}
    assert by_stage == {"预算": 1500, "签约": 1200, "收入": 980}
    assert by_stage["收入"] == next(int(r["revenue"]) for r in demand if r["buyer"] == "云岑")
    return by_stage


@step(48, "计算头部客户占比，并重算剔除最大客户后的增长。")
def concentration():
    prior = {"云岑": 700, "微垣": 650, "万川": 500, "轻岛": 280, "雾桐": 130}
    ranked = sorted(demand, key=lambda r: int(r["revenue"]), reverse=True)
    total = sum_int(ranked, "revenue")
    top = int(ranked[0]["revenue"])
    remaining = sum_int(ranked[1:], "revenue")
    previous = sum(prior.values())
    assert (top, total, previous, remaining) == (980, 2640, 2260, 1660)
    without_top = D(remaining) / D(previous - prior[ranked[0]["buyer"]]) - 1
    growth = D(total) / D(previous) - 1
    assert without_top < growth and growth > 0
    return {"topShare": str((D(top) / D(total)).quantize(D(".0001"))),
            "totalGrowth": str(growth.quantize(D(".0001"))),
            "withoutTopGrowth": str(without_top.quantize(D(".0001")))}


@step(49, "行业、用户、渗透率和应用收入按同一合成切片取数据。")
def penetration():
    segments = [{"行业": r["task"], "活跃": int(r["active"]), "收入": int(r["revenue"]),
                 "付费占活跃": str((D(r["paid"]) / D(r["active"])).quantize(D(".0001")))}
                for r in demand if r["group"] == "企业"]
    assert [r["付费占活跃"] for r in segments] == ["0.2656", "0.0930"]
    assert sum(r["收入"] for r in segments) == 650
    return {"slice": "企业", "rows": segments}


@step(50, "有证据但未量化的需求与已披露的零明确区分。", CONTRACT)
def unknown_demand():
    amounts = [int(r["value"]) if r["value"] else None for r in coverage]
    layout = panel(category_chart("bar", "需求证据", [r["statement"] for r in coverage],
                                  [{"label": "已披露量", "values": amounts}]))
    assert layout["series"][0]["values"] == [8, None, 0]
    return {"values": amounts, "unquantifiedProof": coverage[1]["record"]}


# Distinct expense categories; this helper is also used by chart inputs below.
EXPENSES = ("model", "retrieval", "human", "rework", "hosting")
def cost(row):
    return sum(int(row[e]) for e in EXPENSES)


@step(51, "分母为真正解决的任务数，不误用 API 调用／尝试次数。")
def per_resolved():
    row = unit[0]
    attempt = D(cost(row)) / D(row["attempts"])
    resolved = D(cost(row)) / D(row["resolved"])
    assert (cost(row), int(row["resolved"])) == (42, 85)
    assert resolved > attempt
    return {"sameCost": 42, "perAttempt": str(attempt), "perResolved": str(resolved.quantize(D(".0001")))}


@step(52, "模型、检索、复核、返工和托管各自计入一次。")
def cost_components():
    r = unit[1]
    expenses = {field: int(r[field]) for field in EXPENSES}
    assert expenses == {"model": 14, "retrieval": 5, "human": 12, "rework": 4, "hosting": 6}
    assert sum(expenses.values()) == 41
    return expenses


@step(53, "按上下文、输出、缓存和重试分组，无混算不同负载。")
def strata():
    keys = ("length", "output", "cache", "retries")
    group_counts = Counter(tuple(int(r[k]) for k in keys) for r in unit)
    assert group_counts == {(1000, 500, 1, 0): 2, (2400, 990, 0, 2): 2}
    return [{"stratum": k, "rows": v} for k, v in sorted(group_counts.items())]


@step(54, "只对同负载且质量差不超过 2 分的 A/B 情景比较每任务成本。")
def quality_compare():
    sample = [r for r in unit if r["kind"] == "在线" and int(r["quality"]) >= 94]
    assert {r["plan"] for r in sample} == {"A", "B"}
    ratio = {r["plan"]: str((D(cost(r)) / D(r["resolved"])).quantize(D(".0001"))) for r in sample}
    assert ratio == {"A": "0.4941", "B": "0.4457"}
    return ratio


@step(55, "从收入叠减各项开支，瀑布图合计与独立毛利算法一致。", CONTRACT)
def waterfall():
    r = unit[0]
    revenue = 72
    deltas = [revenue, *(-int(r[k]) for k in EXPENSES)]
    layout = panel(category_chart("waterfall", "收入到毛利", ["收入", "模型", "检索", "复核", "返工", "托管"],
                                  [{"label": "金额", "unit": "虚构元", "values": deltas}], "虚构元"))
    actual = sum(layout["series"][0]["values"])
    assert actual == 30 == revenue - cost(r)
    assert deltas.index(min(deltas)) == 3
    return {"coreAcceptedDeltas": deltas, "grossProfit": actual, "largestDeduction": "人工复核"}


@step(56, "模型价格、服务量和利用率是相互独立的有界参数。", CONTRACT)
def sliders():
    specs = [("price", "模型价格", 4, 1, 10), ("volume", "服务量", 10, 1, 100), ("utilization", "利用率", 75, 1, 100)]
    p = {"type": "panel", "title": "独立情景参数",
         "state": [{"kind": "number", "name": k, "label": l, "default": v, "min": lo, "max": hi, "step": 1}
                   for k, l, v, lo, hi in specs],
         "layout": {"type": "metric", "label": "每容量成本", "value": {"expr": "price * volume * 100 / utilization"}}}
    compiled = normalized_component(p)
    assert compiled and len(compiled["state"]) == 3
    assert compiled["layout"]["value"]["ast"]
    return {"coreAcceptedInputs": [x["name"] for x in compiled["state"]],
            "compiled": compiled["layout"]["value"]["ast"]}


@step(57, "降价 20% 的收入持平点需用量增加 25%，未达时仍低于基准。")
def elasticity():
    p0, volume0 = D("10"), D("100")
    p1 = p0 * (1 - D(".20"))
    required = p0 * volume0 / p1
    rows = [(v, str(p1 * v)) for v in (120, 125, 130)]
    assert required == 125 and p1 * 120 < p0 * volume0 == p1 * 125 < p1 * 130
    return {"volumeRequired": str(required), "revenueByVolume": rows}


@step(58, "展示单任务利润与全公司利润不同；将其他业务与间接开支分开。")
def segment_vs_company():
    r = unit[0]
    task_gross = 72 - cost(r)
    company_profit = task_gross + 12 - 47
    assert (task_gross, company_profit) == (30, -5)
    return {"taskGross": task_gross, "companyOperating": company_profit}


@step(59, "质量和成本散点的每个数对应原样本；缺质量的点不能被伪造。", CONTRACT)
def scatter():
    sample = [{"sample": f"sample-{i}", "x": int(r["quality"]), "y": cost(r)} for i, r in enumerate(unit, 1)]
    chart = {"type": "chart", "kind": "scatter", "title": "质量与成本", "x": {"label": "质量"},
             "y": {"label": "成本"}, "select": "point",
             "series": [{"label": "已测样本", "points": [[r["x"], r["y"]] for r in sample]}]}
    assert panel(chart)["select"] == "point"
    bad = {**chart, "series": [{"label": "无依据", "points": [[95, None], [96, 41]]}]}
    assert normalized_component({"type": "panel", "title": "缺样本", "layout": bad}) is None
    return {"sampleBindings": sample, "missingCoordinateRejected": True,
            "limitation": "验证核心声明与原数据索引，未验证桌面点击回看样本"}


@step(60, "保存假设时保存来源类别；实测、披露、模拟可区分且原记录不被覆盖。")
def assumption_types():
    source = records("name,value,basis\nquality,95,实测\nrevenue,72,披露\nprice_drop,0.2,演练")
    restored = json.loads(json.dumps({"revision": 1, "inputs": source}, ensure_ascii=False))
    updated = {**restored, "revision": 2, "inputs": [dict(r) for r in restored["inputs"]]}
    next(r for r in updated["inputs"] if r["name"] == "price_drop")["value"] = "0.25"
    assert [r["basis"] for r in restored["inputs"]] == ["实测", "披露", "演练"]
    assert restored["inputs"][-1]["value"] == "0.2" and updated["inputs"][-1]["value"] == "0.25"
    return {"revisionOne": restored, "revisionTwo": updated}


@step(61, "在同一层对照直接竞争者，并单列自建等替代方案。")
def in_layer():
    selected = [r["name"] for r in alternatives if r["layer"] == "模型" and "自建" not in r["name"]]
    substitutes = [r["name"] for r in alternatives if r["layer"] == "模型" and "自建" in r["name"]]
    assert selected == ["望河模型", "林杉模型"] and substitutes == ["自建方案"]
    return {"competitors": selected, "alternatives": substitutes}


@step(62, "竞争对比矩阵保留质量、成本、交付、生态、切换难度五项。", CONTRACT)
def matrix():
    metrics = ("quality", "cost", "delivery", "ecosystem", "switch")
    rows = [[r["name"], *[r[j] for j in metrics]] for r in alternatives if r["layer"] == "模型"]
    p = {"type": "panel", "title": "模型对照矩阵", "layout": {"type": "table", "select": "row",
         "columns": ["方案", "质量", "成本", "交付", "生态", "切换难度"], "rows": rows}}
    normalized = normalized_component(p)
    assert normalized and len(normalized["layout"]["columns"]) == 6
    assert normalized["layout"]["rows"][1] == ["林杉模型", "97", "56", "10", "8", "6"]
    return {"coreAcceptedRows": normalized["layout"]["rows"]}


@step(63, "榜单最高的模型如果达不到客户质量/交付阈值，不能列为通过。")
def customer_standard():
    choices = [r for r in alternatives if r["layer"] == "模型"]
    top_benchmark = max(choices, key=lambda r: int(r["benchmark"]))["name"]
    fit = [r["name"] for r in choices if int(r["quality"]) >= 95 and int(r["delivery"]) <= 10]
    assert top_benchmark == "自建方案" and top_benchmark not in fit
    assert fit == ["望河模型", "林杉模型"]
    return {"benchmarkLeader": top_benchmark, "meetsBuyerStandard": fit}


@step(64, "一次性优势与长期壁垒各链到对应证据，未经验证的候选不升级。")
def moat_evidence():
    materials = records("claim,category,proof,strength\n一次返利,一次性,OFFER-M1,原始合同\n接口锁定,长期候选,CASE-A,迁移记录\n独占优势,长期候选,RUMOR-X,仅传闻")
    support = {r["claim"]: [r["category"], r["proof"]] for r in materials if r["strength"] != "仅传闻"}
    assert support == {"一次返利": ["一次性", "OFFER-M1"], "接口锁定": ["长期候选", "CASE-A"]}
    return {"evidenceBacked": support, "unconfirmed": ["独占优势"]}


@step(65, "供应商切换时只列出受影响的鉴权、适配等环节，不触动已兼容部分。")
def substitute_work():
    catalog = records("item,望河,林杉\n文本格式,JSON,JSON\n鉴权,OAuth,API-key\n向量维度,1024,768\n部署地区,甲,甲")
    changed = [r["item"] for r in catalog if r["望河"] != r["林杉"]]
    assert changed == ["鉴权", "向量维度"]
    return {"replace": changed, "keep": [r["item"] for r in catalog if r["item"] not in changed]}


@step(66, "同一对实体的客户与投资人身份必须同时可见，不能丢掉其一。", CONTRACT)
def multi_relations():
    kinds = [r["type"] for r in relationships if r["dst"] == "望河模型"]
    assert kinds == ["客户", "投资人"]
    # A numeric relation chart must not silently merge the two business meanings.
    # Switch to the existing architecture renderer, which carries typed parallel edges.
    relevant = [r for r in relationships if r["dst"] == "望河模型"]
    edges = [{"from": "app", "to": "model", "label": f"{r['type']} · {r['proof']}"}
             for r in relevant]
    view = {"type": "diagram", "kind": "architecture", "title": "双重身份",
            "nodes": [{"id": "app", "label": "电鳐应用"}, {"id": "model", "label": "望河模型"}],
            "edges": edges}
    compiled = normalized_component({"type": "panel", "title": "类型化关系", "layout": view})
    assert compiled and compiled["layout"]["edges"] == edges
    raw = {"type": "chart", "kind": "relation", "title": "数值关系", "x": {"label": "关系"},
           "graphNodes": ["电鳐应用", "望河模型"],
           "series": [{"label": "无关系类型", "links": [[0, 1, 1], [0, 1, 2]]}]}
    assert normalized_component({"type": "panel", "title": "平行关系", "layout": raw}) is None
    return {"distinctRoles": kinds, "proof": [r["proof"] for r in relevant],
            "coreAcceptedTypedEdges": compiled["layout"]["edges"],
            "representation": "复用架构图双边，不使用仅含数字权重的 relation 图"}

@step(67, "自建、外采、开源部署按约束比较，不能只用单价。")
def build_buy_open():
    options = records("option,within,audit,setup\n自建,yes,yes,16\n外采,no,yes,5\n开源部署,yes,no,8")
    fit = [r["option"] for r in options if r["within"] == "yes" and r["audit"] == "yes" and int(r["setup"]) <= 18]
    no_audit = [r["option"] for r in options if r["within"] == "yes" and int(r["setup"]) <= 18]
    assert fit == ["自建"] and no_audit == ["自建", "开源部署"]
    return {"strict": fit, "ifAuditChanges": no_audit}


@step(68, "价格变化独立列出供给、补贴、竞争三个证据项；归因未确认则保持未定。")
def price_reason():
    history = records("cause,delta,proof,status\n供给,-2,PRICE-1,已证实\n补贴,-3,OFFER-2,已证实\n竞争,-4,NEWS-3,待核实")
    known = sum(int(r["delta"]) for r in history if r["status"] == "已证实")
    assert known == -5 and -9 - known == -4
    return {"observedChange": -9, "supportedAttribution": known, "unresolved": -4}


@step(69, "反方论证必须引用能动摇壁垒的迁移记录，并保留来源。")
def counter_moat():
    claims = records("claim,supports,proof\n切换周期长,是,CASE-A\n同规格供应已完成迁移,否,CASE-B")
    contrary = [r for r in claims if r["supports"] == "否" and r["proof"]]
    assert [(r["claim"], r["proof"]) for r in contrary] == [("同规格供应已完成迁移", "CASE-B")]
    return contrary


@step(70, "相反证据导致保留争议，不能平均成一个分数。")
def dispute():
    observations = records("statement,verdict,source\n客户需要新接口,yes,AUDIT-5\n客户不需要新接口,no,AUDIT-6")
    votes = {r["verdict"] for r in observations}
    status = "待核实" if len(votes) > 1 else "暂一致"
    assert len(votes) == 2 and status == "待核实"
    return {"status": status, "evidence": [r["source"] for r in observations]}


@step(71, "终端支付到应用、模型、算力、能源的资金链各边金额与账本一致。", CONTRACT)
def value_flow():
    nodes = list(dict.fromkeys(a for t in ledger for a in (t["payer"], t["receiver"])))
    edges = [[nodes.index(t["payer"]), nodes.index(t["receiver"]), int(t["amount"])] for t in ledger]
    chart = {"type": "chart", "kind": "sankey", "title": "产业支付流", "x": {"label": "参与方"},
             "graphNodes": nodes, "series": [{"label": "账本金额", "links": edges}]}
    layout = panel(chart)
    assert nodes == ["终端客户", "电鳐应用", "望河模型", "云岑算力", "能源商"]
    assert [r[2] for r in layout["series"][0]["links"]] == [120, 60, 35, 14]
    return {"coreAcceptedNodes": nodes, "debitCredit": edges}


@step(72, "双边记账只保留一次业务流水，终端实际支付不是内部收入的和。")
def eliminate_transfer():
    two_sided = [(r["id"], side, int(r["amount"])) for r in ledger for side in ("payer", "receiver")]
    ids = dict((row[0], row[2]) for row in two_sided)
    terminal = sum(int(r["amount"]) for r in ledger if r["payer"] == "终端客户")
    assert (len(two_sided), len(ids), sum(ids.values()), terminal) == (8, 4, 229, 120)
    return {"entries": len(two_sided), "uniqueTransactions": len(ids), "grossFlowNotRevenue": sum(ids.values()),
            "terminalsPaid": terminal}


@step(73, "单列经营收入与投资收益，报告的总变化和经营变化可能相反。")
def exclude_investment():
    reported = records("period,product,investment\nbase,100,1\nlatest,96,11")
    a, b = [[int(r["product"]), int(r["investment"])] for r in reported]
    assert b[0] - a[0] == -4 and sum(b) - sum(a) == 6
    return {"productChange": b[0] - a[0], "totalChange": sum(b) - sum(a)}


@step(74, "销量、单价、结构、汇兑四项解释后的增长桥接与帐面差额相等。", CONTRACT)
def driver_bridge():
    base, target = 100, 120
    drivers = records("driver,delta\n销量,12\n单价,-5\n结构,8\n汇率,5")
    contributions = [int(r["delta"]) for r in drivers]
    chart = panel(category_chart("waterfall", "增长解释", [r["driver"] for r in drivers],
                                 [{"label": "变化", "values": contributions}]))
    assert sum(chart["series"][0]["values"]) == target - base == 20
    return {"reported": [base, target], "sumDrivers": sum(contributions), "drivers": drivers}


@step(75, "毛利、营业利润、自由现金流各自计算并显式展示回款错位。")
def cash_mismatch():
    r = next(r for r in accounts if r["company"] == "望河模型")
    gp = int(r["product"]) - int(r["cogs"])
    operating = gp - int(r["opex"])
    fcf = int(r["cfo"]) - int(r["capex"])
    assert (gp, operating, fcf) == (38, 19, -8)
    return {"grossProfit": gp, "operatingProfit": operating, "freeCashFlow": fcf}


@step(76, "支出、折旧、融资和长期承诺四项分别列名和金额，不能当成同一成本。")
def liquidity():
    r = next(r for r in accounts if r["company"] == "云岑算力")
    four = {key: int(r[key]) for key in ("capex", "depreciation", "debt", "commitment")}
    assert four == {"capex": 23, "depreciation": 12, "debt": 44, "commitment": 35}
    return four


@step(77, "从总产出中分离内部消耗，只列出各公司对外销售，不把它们当成终端支出。")
def internal_consumption():
    rows = {r["company"]: int(r["product"]) - int(r["internal"]) for r in accounts}
    assert rows == {"电鳐应用": 120, "望河模型": 60, "云岑算力": 28}
    assert sum(rows.values()) == sum_int(accounts, "product") - sum_int(accounts, "internal")
    return rows


@step(78, "按同一经营参数计算不同利用率的利润弹性，不用行业均值覆盖。")
def utilization():
    profit = {u: (150 - 60) * u // 100 - 35 for u in (30, 60, 90)}
    assert profit == {30: -8, 60: 19, 90: 46}
    return profit


@step(79, "异常项要保有原财报证据和位置；图表点是否能一键打开原文单独验。", CONTRACT)
def evidence_binding():
    data = records("line,amount,proof,loc\n收入,120,SYNTH-Q2,2:row5\n减值,-19,SYNTH-Q2,7:row31")
    layout = panel(category_chart("waterfall", "异常损益", [r["line"] for r in data],
                                  [{"label": "金额", "values": [int(r["amount"]) for r in data]}]))
    assert layout["select"] == "point" and data[1]["proof"] == "SYNTH-Q2" and data[1]["loc"] == "7:row31"
    return {"abnormalRow": data[1], "coreRecognizesPointSelection": True,
            "limitation": "原文引用为夹具逻辑；核心普通图表未校验数据行与 PDF 页跳转"}


@step(80, "分清收款方、正利润与大额长期承诺，不能以金额最大判定三者一致。")
def distribution_summary():
    inbound = grouped(ledger, "receiver", "amount")
    positive = {r["company"]: int(r["product"]) - int(r["cogs"]) - int(r["opex"]) for r in accounts}
    commitments = {r["company"]: int(r["commitment"]) for r in accounts}
    assert inbound["电鳐应用"] == 120 and positive["云岑算力"] == 8 and commitments["云岑算力"] == 35
    return {"recipients": inbound, "operatingProfits": positive, "commitmentHolders": commitments}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    assert sorted(cases) == list(range(41, 81))
    output = []
    for i, (expected, layer, check) in sorted(cases.items()):
        try:
            observed = check()
            assert observed is not None
            status = "partial"
        except Exception as err:
            status = "fail"
            observed = {"error": f"{type(err).__name__}: {err}"}
        output.append({"id": i, "expected": expected, "observed": observed, "status": status, "layer": layer})
    result = "".join(json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n" for row in output)
    if args.out:
        args.out.write_text(result, encoding="utf-8")
    else:
        print(result, end="")
    if any(row["status"] == "fail" for row in output):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
