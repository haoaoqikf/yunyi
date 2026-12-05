"""Acceptance reference for AI industry research steps 081–120.

All companies, prices, relationships and dates below are synthetic. The runner
passes no information to a model or provider. It verifies semantic oracles,
not behavior of the app; green oracle results are emitted as partial coverage.
"""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import dataclass
from hashlib import sha256
import json
from threading import Barrier

RECEIPTS = []
ORACLE = "test_fixture_reference"


def check(id, expected, calculate):
    try:
        observed = calculate()
        status = "partial" if observed == expected else "fail"
    except Exception as error:
        observed = {"error": type(error).__name__, "reason": str(error)}
        status = "fail"
    RECEIPTS.append(dict(id=id, expected=expected, observed=observed, status=status, layer=ORACLE))


def pending(id, expected, reason):
    RECEIPTS.append(dict(id=id, expected=expected, observed=reason, status="not_run", layer="app_required"))


@dataclass(frozen=True)
class Evidence:
    id: str
    published: str
    period: str
    role: str
    pages: tuple[str, ...]
    number: int | None = None

    @property
    def digest(self):
        return sha256("\n".join(self.pages).encode()).hexdigest()


DOCS = [
    Evidence("filing-A1", "2026-07-01", "2026-H1", "supplier", ("cover", "出货 18"), 18),
    Evidence("filing-A2", "2026-09-10", "2026-H1", "supplier", ("cover", "出货更正 20"), 20),
    Evidence("purchase-B", "2026-07-18", "2026-H1", "customer", ("cover", "采购 12"), 12),
    Evidence("report-C", "2026-07-23", "2026-H1", "independent", ("cover", "估计使用 16"), 16),
]


def asof(documents, cutoff):
    return [doc for doc in documents if doc.published <= cutoff]


def latest_filing(cutoff):
    return max((doc for doc in asof(DOCS, cutoff) if doc.id.startswith("filing-A")), key=lambda d: d.published)


def cite(doc, page, phrase):
    assert phrase in doc.pages[page - 1], "citation text not found at bound page"
    return {"id": doc.id, "page": page, "digest": doc.digest, "snippet": phrase}


def needed_revenue(enterprise_price, cash_conversion, annual_discount, terminal_growth):
    if cash_conversion <= 0 or annual_discount <= terminal_growth:
        return None
    return round(enterprise_price * (annual_discount - terminal_growth) / cash_conversion, 4)


def capacity(plan, power, packaging, interconnect):
    constraints = {"计划": plan, "供电": power, "封装": packaging, "互连": interconnect}
    if not all(type(value) is int and value >= 0 for value in constraints.values()):
        raise ValueError("capacity must be known nonnegative integer")
    supply = min(constraints.values())
    return {"delivered": supply, "gap": plan - supply,
            "binding": [k for k, value in constraints.items() if value == supply]}


PEERS = {
    "Atlas": ("芯片制造", ("发货", "产能利用率")),
    "Borealis": ("芯片制造", ("发货", "产能利用率")),
    "Cirrus": ("应用订阅", ("续费", "席位")),
    "Drift": ("基础设施租用", ("上架", "利用率")),
}
PROJECTS = (
    {"id": "ORBIT", "region": "R1", "month": 6, "units": 30, "status": "confirmed"},
    {"id": "NOVA", "region": "R2", "month": 10, "units": 25, "status": "confirmed"},
    {"id": "ECHO", "region": "R1", "month": 11, "units": 20, "status": "announced"},
)


def view(projects, by_month, version=1):
    visible = [p for p in projects if p["month"] <= by_month and p["status"] == "confirmed"]
    return {
        "version": version,
        "map": {region: sum(p["units"] for p in visible if p["region"] == region)
                for region in sorted({p["region"] for p in visible})},
        "timeline": [[p["id"], p["month"]] for p in sorted(visible, key=lambda p: p["month"])],
        "dependencies": [p["id"] for p in visible],
        "capacity": sum(p["units"] for p in visible),
    }


def scenario_recovery():
    attempts = Counter()
    ready = Barrier(3)

    def calculate(name, values, first=True):
        attempts[name] += 1
        if first:
            ready.wait(timeout=3)
        if name == "受限" and first:
            raise IOError("fixture reports unavailable source")
        return capacity(**values)["delivered"]

    inputs = {
        "基准": dict(plan=100, power=70, packaging=100, interconnect=100),
        "需求超预期": dict(plan=120, power=115, packaging=117, interconnect=120),
        "受限": dict(plan=100, power=75, packaging=68, interconnect=100),
    }
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {n: pool.submit(calculate, n, x) for n, x in inputs.items()}
        good = {n: futures[n].result(timeout=5) for n in ("基准", "需求超预期")}
        try:
            futures["受限"].result(timeout=5)
        except IOError:
            good["受限"] = pool.submit(calculate, "受限", inputs["受限"], False).result(timeout=5)
    return {"delivered": good, "attempts": dict(attempts)}


def change_projection():
    source = deepcopy(PROJECTS)
    original = view(source, 12)
    source[0]["month"] += 6
    revised = view(source, 11, 2)
    return {"v1": original, "v2": revised}


def lock_and_update():
    source = {"power": (70, 3, True), "packaging": (82, 1, False)}
    for key, proposal in {"power": (80, 4), "packaging": (86, 2)}.items():
        old, version, locked = source[key]
        if not locked and proposal[1] > version:
            source[key] = (*proposal, locked)
    return {k: v[0] for k, v in source.items()}


def compare_and_restore():
    state = {1: {"power": 70, "packaging": 100}, 2: {"power": 90, "packaging": 100}}
    original = deepcopy(state)
    one, two = (capacity(100, **state[v], interconnect=100)["delivered"] for v in (1, 2))
    chosen = 1
    return {"comparison_delta": two - one, "restored_power": state[chosen]["power"], "unchanged": original == state}


def compare_multiples(observation, comparator):
    requirements = {
        "收入": ("revenue", ("business", "currency", "period")),
        "利润": ("profit", ("business", "currency", "period", "accounting")),
        "自由现金流": ("fcf", ("business", "currency", "period", "capital_scope")),
    }
    return [name for name, (measure, dimensions) in requirements.items()
            if observation[measure] > 0 and comparator[measure] > 0
            and all(observation[key] == comparator[key] for key in dimensions)]


def multi_comparison():
    baseline = dict(revenue=120, profit=10, fcf=15, business="infra", currency="fixture",
                    period="2026-H1", accounting="A", capital_scope="net")
    return {"盈利且口径一致": compare_multiples(baseline, baseline),
            "亏损且资本口径不一致": compare_multiples({**baseline,"profit":-10,"capital_scope":"gross"}, baseline),
            "跨业务": compare_multiples({**baseline,"business":"applications"}, baseline)}


def concentration_risk():
    before, now = {"A":50,"B":26,"C":24}, {"C":20,"A":95,"B":25}
    largest = max(now, key=now.get)
    growth = lambda included: round((sum(now[c] for c in included) / sum(before[c] for c in included) - 1) * 100)
    return {"all_pct": growth(now), "exclude_largest_pct": growth(set(now)-{largest}), "largest": largest}


def exclude_often_delayed():
    projects = deepcopy(PROJECTS)
    for row in projects:
        row["milestones"] = {"ORBIT": [5,6], "NOVA": [6,10,11], "ECHO": [10,11]}[row["id"]]
    affected = {row["id"] for row in projects if len(row["milestones"]) >= 3}
    remaining = [row for row in projects if row["id"] not in affected]
    return {"confirmed_before":view(projects,12)["capacity"], "confirmed_after":view(remaining,12)["capacity"],
            "removed":sorted(affected)}


def export_demo():
    snapshot = view(PROJECTS, 12, 7)
    package = {
        "chart": {"version": snapshot["version"], "data": snapshot["timeline"]},
        "assumptions": {"version": snapshot["version"], "confirmed_only": True},
        "evidence": {"version": snapshot["version"], "source": latest_filing("2026-08-01").id},
        "open_questions": {"version": snapshot["version"], "items": ["ECHO 投产日待验证"]},
    }
    def versions(candidate):
        return sorted({part["version"] for part in candidate.values()})
    out = json.loads(json.dumps(package, ensure_ascii=False))
    stale = deepcopy(out)
    stale["evidence"]["version"] = 6
    return {"versions": versions(out), "source": out["evidence"]["source"], "stale_detected":len(versions(stale)) > 1,
            "questions": out["open_questions"]["items"], "timeline_count": len(out["chart"]["data"])}


def main():
    check(81, ["Atlas", "Borealis"], lambda: sorted(n for n, details in PEERS.items() if details[0] == PEERS["Atlas"][0]))
    check(82, {"盈利且口径一致":["收入","利润","自由现金流"],"亏损且资本口径不一致":["收入"],"跨业务":[]},
          multi_comparison)
    check(83, ["2026-08-01", "filing-A1", 18, 120],
          lambda: ["2026-08-01", latest_filing("2026-08-01").id, latest_filing("2026-08-01").number,
                   max(((t, p) for t, p in [("2026-07-30", 120), ("2026-08-02", 160)] if t <= "2026-08-01"))[1]])
    check(84, ["capital_intensity", "cash_collection", "growth", "operating_margin"],
          lambda: sorted(k for k, v in {"growth": .2, "operating_margin": .25, "capital_intensity": .1,
                                       "cash_collection": .9}.items() if type(v) is float))
    check(85, {"required_fcf": 60.0, "required_revenue": 400.0},
          lambda: {"required_fcf": round(1000 * (.09 - .03), 4), "required_revenue": needed_revenue(1000, .15, .09, .03)})
    check(86, [[400.0, 466.6667], [300.0, 350.0]],
          lambda: [[needed_revenue(1000, m, r, .03) for r in [.09, .10]] for m in [.15, .20]])
    check(87, {"mean": 58, "max": 100, "different": True}, lambda: {"mean": round(sum([40, 43, 48, 59, 100]) / 5),
          "max": max([40, 43, 48, 59, 100]), "different": round(sum([40, 43, 48, 59, 100]) / 5) != max([40, 43, 48, 59, 100])})
    check(88, {"similar_retention": True, "implied_revenue_gap": 200.0},
          lambda: {"similar_retention": abs(.82 - .81) < .02,
                   "implied_revenue_gap": needed_revenue(1500, .15, .09, .03) - needed_revenue(1000, .15, .09, .03)})
    check(89, ["芯片制造", "filing-A1", 2, "出货 18", 64],
          lambda: [PEERS["Atlas"][0], (r := cite(latest_filing("2026-08-01"), 2, "出货 18"))["id"], r["page"], r["snippet"], len(r["digest"])])
    check(90, [None, None], lambda: [needed_revenue(1000, 0, .09, .03), needed_revenue(1000, .15, .03, .03)])
    check(91, {"基准":70,"需求超预期":115,"受限":68}, lambda: {n: capacity(*v)["delivered"] for n,v in
          {"基准":(100,70,100,100),"需求超预期":(120,115,117,120),"受限":(100,75,68,100)}.items()})
    check(92, {"delivered":70,"gap":30,"binding":["供电"]}, lambda: capacity(100,70,100,100))
    check(93, {"delivered":90,"gap":10,"binding":["供电"]}, lambda: capacity(100,70+20,100,100))
    check(94, {"delivered":82,"gap":18,"binding":["封装"]}, lambda: capacity(100,70+20,82,100))
    check(95, {"v1":{"version":1,"map":{"R1":30,"R2":25},"timeline":[["ORBIT",6],["NOVA",10]],"dependencies":["ORBIT","NOVA"],"capacity":55},
               "v2":{"version":2,"map":{"R2":25},"timeline":[["NOVA",10]],"dependencies":["NOVA"],"capacity":25}}, change_projection)
    check(96, {"usage_growth_pct":50,"revenue_growth_pct":-10,"utilization_pct":75},
          lambda: {"usage_growth_pct":round((150/100-1)*100),"revenue_growth_pct":round(((.6*150)/(1*100)-1)*100),
                   "utilization_pct":round(150/200*100)})
    check(97, [["NOVA", 1, "filing-A1"], ["用户拉长部署", 2, None]],
          lambda: [[item, depth, ref] for depth, relations in enumerate([{"NOVA":"filing-A1"},{"用户拉长部署":None}], 1)
                   for item, ref in relations.items()])
    check(98, {"delivered":{"基准":70,"需求超预期":115,"受限":68},"attempts":{"基准":1,"需求超预期":1,"受限":2}}, scenario_recovery)
    check(99, {"power":70,"packaging":86}, lock_and_update)
    check(100, {"comparison_delta":20,"restored_power":70,"unchanged":True}, compare_and_restore)
    check(101, {"supplier":18,"customer":12,"independent":16},
          lambda: {doc.role:doc.number for doc in asof(DOCS, "2026-08-01")})
    check(102, ["客户续费率跌破基准", "并网持续推迟", "实际供货未增"], lambda: [
          row[0] for row in sorted([("实际供货未增",7),("新增媒体摘要",1),("客户续费率跌破基准",10),("并网持续推迟",9)],
                                    key=lambda row:-row[1])[:3]])
    check(103, {"all_pct":40,"exclude_largest_pct":-10,"largest":"A"}, concentration_risk)
    check(104, {"confirmed_before":55,"confirmed_after":30,"removed":["NOVA"]}, exclude_often_delayed)
    check(105, {"then":18,"later":20,"revision":2}, lambda: {"then": latest_filing("2026-08-01").number,
          "later":latest_filing("2026-10-01").number,"revision":latest_filing("2026-10-01").number-latest_filing("2026-08-01").number})
    check(106, ["事实更正","推理错误","条件后来变化"],
          lambda: ["事实更正" if corrected else "推理错误" if invalid else "条件后来变化"
                   for corrected, invalid in [(True,False),(False,True),(False,False)]])
    check(107, {"事实":1,"推演":1,"无证据":1},
          lambda: dict(Counter("事实" if src else "推演" if assumption else "无证据"
                               for src, assumption in [("filing-A1",False),(None,True),(None,False)])))
    check(108, ["交付受限","供给预测"], lambda: sorted(k for k, refs in {
          "需求趋势":{"purchase-B"},"交付受限":{"filing-A1","purchase-B"},"供给预测":{"filing-A1"}}.items()
          if "filing-A1" in refs))
    pending(109, "独立复核者不见原结论而自行看材料写判断", "未招募独立复核者，不能用同一参考逻辑模拟独立意见")
    check(110, {"prior":.8,"revised":.5,"reason":"供应披露已更正"}, lambda: (lambda old, new: {
          "prior":old["confidence"],"revised":new["confidence"],"reason":new["reason"]})(
              {"confidence":.8,"reason":"初始"}, {"confidence":.5,"reason":"供应披露已更正"}))
    pending(111, "实际前端一页结论中文字与图表交错、可读", "本参考脚本无真实前端或人工视觉验收")
    check(112, {"appendix_refs":["filing-A1","purchase-B"],"brief_matches":True,"scenario_matches":True},
          lambda: (lambda appendix, brief, scenario: {"appendix_refs":sorted(appendix),
          "brief_matches":all(i in appendix for i in brief),"scenario_matches":all(i in appendix for i in scenario)})(
             {"filing-A1":2,"purchase-B":2},["filing-A1"],["purchase-B","filing-A1"]))
    check(113, ["NOVA 并网","ORBIT 日期修订"], lambda: sorted({
          "NOVA 并网","ORBIT 日期修订","ECHO 规划"}-{"ECHO 规划","ORBIT 原投运时间"}))
    check(114, {"unique_announcements":1,"source_count":2}, lambda: (lambda pairs: {
          "unique_announcements":len({(project, revision) for project, revision, source in pairs}),
          "source_count":len({source for project, revision,source in pairs})})([
             ("NOVA",2,"运营商"),("NOVA",2,"项目公告镜像")]))
    pending(115, "实际左栏点击只填草稿不自动发送", "需要实际浏览器交互和发送计数")
    pending(116, "重开未完分析回到同公司、时段、原件", "需要工作台持久化、真实重启与 DOM 检查")
    pending(117, "另一行业在前台时旧 AI 任务晚到不抢焦点", "需要在真实应用跨任务故障注入")
    check(118, {"versions":[7],"source":"filing-A1","stale_detected":True,"questions":["ECHO 投产日待验证"],"timeline_count":2}, export_demo)
    check(119, {"unchanged":["需求趋势"],"invalidated":["供给预测"]}, lambda: (lambda deps, changed: {
          "unchanged":sorted(k for k,v in deps.items() if not v & changed),
          "invalidated":sorted(k for k,v in deps.items() if v & changed)})(
             {"需求趋势":{"purchase-B"},"供给预测":{"filing-A1"}},{"filing-A1"}))
    check(120, ["现行供电许可","实际出货","收费续约"], lambda: [name for name, *_ in sorted([
          ("收费续约",6,1),("现行供电许可",9,2),("媒体摘要",1,1),("实际出货",8,2)],
          key=lambda row:(-row[1],row[2]))[:3]])
    assert [item["id"] for item in RECEIPTS] == list(range(81,121))
    for result in RECEIPTS:
        print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    if any(item["status"] == "fail" for item in RECEIPTS):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
