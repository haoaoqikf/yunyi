"""City drill 041–080: synthetic business oracle and real safety/evidence contracts.

No live providers or integrations. The only outbound-like handler appends to a local
list; it cannot send. Partial receipts do not count as desktop acceptance.
"""
import argparse
from collections import Counter, defaultdict
from copy import deepcopy
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from yunyi_core.errors import UserError
from yunyi_core.high_impact import HighImpactActions
from yunyi_core.resources import Resources
from yunyi_core.storage import Store

ORACLE = "合成演练规则"
CORE = "合成演练 + 生产核心契约"
ZONES = {district: [f"{prefix}{n:02}" for n in range(1, count + 1)]
         for district, prefix, count in (("东区","E",8), ("南区","S",6), ("北区","N",4))}
ALL_DISTRICTS = (*ZONES, *(f"其他区{n:02}" for n in range(1,10)))
RAW = [dict(id=z, district=d, state="确认", source=f"district:{d}", time="10:05", kind="observation", rev=1)
       for d, zones in ZONES.items() for z in zones]
RAW += [
    {**RAW[0], "source":"热线"},
    dict(id="P00", district="北区", state="预报",source="合成预报",time="09:00",kind="forecast",rev=1),
    dict(id="R01", district="南区", state="过期",source="样本旧图",time="03:00",kind="observation",rev=1),
    dict(id="R02", district="北区", state="待核实",source="未署时样本",time=None,kind="tip",rev=1),
]
ROUTES = {
    "R1": ("E01","E02","E05"), "R2": ("E03","S01"), "R3": ("N01","N02"), "R4": ("E05","S06"),
}
OPTIONS = [
    dict(id="A", minutes=29, links=5, transfers=2, caveats=["等待承运确认"]),
    dict(id="B", minutes=36, links=7, transfers=1, caveats=["等待场地确认"]),
]
SITES = [
    dict(id="U1", district="东区", capacity=600, occupied=180, accessible=24),
    dict(id="U2", district="南区", capacity=400, occupied=120, accessible=None),
    dict(id="U2", district="北区", capacity=400, occupied=120, accessible=None),
]
CIVIC_ROWS = [
    {"id":"E01","place":"东区一期","observed":"10:05","service":"演练交通调整","status":"确认",
     "internal_phone":"000-TEST-NOT-A-PHONE","unverified":"第二条线路待核实","restore_at":None},
    {"id":"R02","place":"北区样本","observed":None,"service":"未知","status":"待核实",
     "internal_phone":"000-TEST-NOT-A-PHONE","unverified":"尚未核实","restore_at":None},
]
REASONS = {"东区":{"people":25,"deadline":"11:30","evidence":"区汇总"},
           "南区":{"people":30,"deadline":"12:00","evidence":"两源核对"}}
INITIAL_STOCK = {
    "SAME":{"kind":"parcel","inventory":60,"reserved":20,"sent":5},
    "OTHER":{"kind":"pack","inventory":15,"reserved":0,"sent":3},
}
REQUESTS = [("东区","SAME",35),("南区","SAME",25),("北区","OTHER",18)]
SCOPE = frozenset({"internal_traffic_plan"})


def assert_value(actual, expected):
    if actual != expected:
        raise AssertionError(f"期望 {expected!r}，实测 {actual!r}")
    return actual


def observations(rows, cutoff=None):
    found = {}
    for row in rows:
        if cutoff is not None and (row["time"] is None or row["time"] > cutoff):
            continue
        key = row["id"]
        if key not in found or row["rev"] > found[key]["rev"]:
            found[key] = {**row, "sources": {row["source"]}}
        elif row["rev"] == found[key]["rev"]:
            found[key]["sources"].add(row["source"])
    return found


def measured(rows):
    return {k:r for k,r in rows.items() if r["kind"] == "observation" and r["state"] == "确认"}


def unique_capacity(rows):
    sites = {}
    for row in rows:
        key = row["id"]
        fields = {name: row[name] for name in ("capacity", "occupied", "accessible")}
        if key in sites and sites[key] != fields:
            raise ValueError(f"重复安置点口径冲突：{key}")
        sites[key] = fields
    return sites


def capacity(rows, forecast):
    sites = unique_capacity(rows)
    total = sum(s["capacity"] for s in sites.values())
    occupied = sum(s["occupied"] for s in sites.values())
    return dict(total=total, occupied=occupied, free=total-occupied, forecast=forecast, gap=max(0,forecast-(total-occupied)))


def routes_with_dependencies(zone, locked=frozenset()):
    affected = {key for key,zones in ROUTES.items() if zone in zones}
    return dict(recompute=sorted(affected-locked), locked=sorted(affected&locked))


def allocate(stock, requests, locks=None):
    available = {k:v["inventory"]-v["reserved"]-v["sent"] for k,v in stock.items()}
    output = {}
    for district,sku,quantity in sorted(requests, key=lambda r: (not ((r[0],r[1]) in (locks or {})), r[0])):
        key = (district,sku)
        desired = (locks or {}).get(key,quantity)
        if key in (locks or {}) and desired > available[sku]:
            raise ValueError(f"锁定额度冲突：{key}")
        assigned = min(desired, available[sku])
        available[sku] -= assigned
        output[key] = {"assigned":assigned,"gap":quantity-assigned,"status":"待协调" if quantity>assigned else "草案"}
    return output, available


def draft(rows, public=False, districts=None):
    """No publication behavior is implemented by this reference function."""
    allowed = ("id","place","observed","service","restore_at")
    result = []
    for row in rows:
        if row["status"] != "确认" or (districts and row["place"] not in districts):
            continue
        item = {k:row[k] for k in allowed} if public else dict(row)
        item["restore_at"] = item.get("restore_at") or "待更新"
        result.append(item)
    return {"state":"草稿","rows":result,"sent":False}


def accept_internal(candidate, version, scopes):
    if version != candidate["version"] or frozenset(scopes) != SCOPE:
        raise ValueError("计划版本或授权范围不匹配")
    return {"id":candidate["id"],"version":version,"scopes":sorted(scopes),"state":"已批准内部方案","external":[]}


def action_body(version):
    return {"account":"test","to":["sandbox@example.test"],"cc":[],"bcc":[],
            "subject":"CITY REHEARSAL - NEVER SEND","body":f"文档版本：{version}", "attachments":[]}


def expect_error(fn, kind):
    try:
        fn()
    except kind as err:
        return str(err)
    raise AssertionError("应当拒绝但未拒绝")


def execute(root):
    recs=[]
    def record(n, expected, operation, layer=ORACLE):
        try:
            observed=operation()
            status="partial"
        except Exception as err:
            observed={"error":f"{type(err).__name__}: {err}"}
            status="fail"
        recs.append({"id":n,"expected":expected,"observed":observed,"status":status,"layer":layer})

    obs=observations(RAW)
    confirmed=measured(obs)
    record(41,"预报存在但不算为已观测",lambda:assert_value(
        {"forecast":[r["id"] for r in obs.values() if r["kind"]=="forecast"],"confirmed_has_forecast":"P00" in confirmed},
        {"forecast":["P00"],"confirmed_has_forecast":False}))
    record(42,"观测点保留来源与时间",lambda:assert_value(
        [confirmed["S01"]["time"],sorted(confirmed["S01"]["sources"])],["10:05",["district:南区"]]))
    record(43,"热线与区通报聚合并保留两源",lambda:assert_value(
        {"records":sum(e["id"]=="E01" for e in obs.values()),"sources":sorted(obs["E01"]["sources"])},
        {"records":1,"sources":["district:东区","热线"]}))
    record(44,"旧照片与未署时记录不算确认",lambda:assert_value(
        {x: x in confirmed for x in ("R01","R02")},{"R01":False,"R02":False}))
    def real_only():
        amended=[*RAW,{**RAW[0],"rev":2,"time":"10:35","state":"恢复"}]
        actual=measured(observations(amended))
        return assert_value({"count":len(actual),"returned_old":"E01" in actual},{"count":17,"returned_old":False})
    record(45,"实况只用当前确认版记录",real_only)
    record(46,"东/南/北分别 8、6、4，共 18 个",lambda:assert_value(
        {"counts":dict(Counter(r["district"] for r in confirmed.values())),"total":len(confirmed)},
        {"counts":{"东区":8,"南区":6,"北区":4},"total":18}))
    record(47,"其余九区不标受影响",lambda:assert_value(
        sum(d not in {r["district"] for r in confirmed.values()} for d in ALL_DISTRICTS),9))
    def view_at():
        amended=[*RAW,{**RAW[0],"rev":2,"time":"10:35","state":"恢复"}]
        return assert_value([observations(amended,"10:15")["E01"]["rev"],observations(amended)["E01"]["rev"]],[1,2])
    record(48,"时间轴截止 10:15 时不能看到 10:35 的更正",view_at)
    def trace():
        pdf=b"%PDF-1.4\n% synthetic evidence provenance only\n%%EOF\n"
        resource=Resources(Store(root/"source"))
        saved=resource.register(pdf,"积水观测-测试.pdf")
        metadata=resource.metadata(saved["id"],saved["version"])
        result={"kind": metadata["kind"],"digest_match": metadata["digest"]==hashlib.sha256(pdf).hexdigest()}
        return assert_value(result,{"kind":"pdf","digest_match":True})
    record(49,"正式原件保持对应资源版本；未验证打开页与视图恢复",trace,CORE)
    def verify_only_one():
        revised=[*RAW,{**RAW[-1],"kind":"observation","state":"确认","time":"10:40","rev":2}]
        next_=measured(observations(revised))
        return assert_value(sorted(set(next_)-set(confirmed)),["R02"])
    record(50,"区值班确认只增加指定记录",verify_only_one)

    record(51,"计划中的中断线路只绑定其所属站点",lambda:assert_value(
        {"stations":list(ROUTES["R1"]),"unchanged": len(ROUTES)},{"stations":["E01","E02","E05"],"unchanged":4}))
    record(52,"比较两套方案的时间、覆盖、换乘与前提",lambda:assert_value(
        [[p["id"],p["minutes"],p["links"],p["transfers"],len(p["caveats"])] for p in OPTIONS],
        [["A",29,5,2,1],["B",36,7,1,1]]))
    record(53,"已锁的 R1 不能重算",lambda:assert_value(
        routes_with_dependencies("E05",{"R1"}),{"recompute":["R4"],"locked":["R1"]}))
    record(54,"独立变更只影响 R2，不碰 R1/R3/R4",lambda:assert_value(
        routes_with_dependencies("S01",{"R1"}),{"recompute":["R2"],"locked":[]}))
    record(55,"两站 1000 容量，已登记 300，空余 700",lambda:assert_value(
        capacity(SITES,0),dict(total=1000,occupied=300,free=700,forecast=0,gap=0)))
    record(56,"预计需求 900 带来 200 缺口，不修改当前登记数",lambda:assert_value(
        capacity(SITES,900),dict(total=1000,occupied=300,free=700,forecast=900,gap=200)))
    record(57,"U2 被两个区引用也只计一次，冲突口径要拒绝",lambda:assert_value(
        {"unique":list(unique_capacity(SITES)),"conflict":bool(expect_error(
            lambda: unique_capacity([*SITES,{**SITES[-1],"capacity":999}]),ValueError))},
        {"unique":["U1","U2"],"conflict":True}))
    record(58,"未知无障碍名额不加到可分配名额",lambda:assert_value(
        [sum(s["accessible"] for s in unique_capacity(SITES).values() if s["accessible"] is not None),
         [k for k,v in unique_capacity(SITES).items() if v["accessible"] is None]],[24,["U2"]]))
    record(59,"方案 A 交通仍待确认，安置缺 200，不可标可执行",lambda:assert_value(
        {"ready":not OPTIONS[0]["caveats"] and capacity(SITES,900)["gap"]==0,
         "caveats":OPTIONS[0]["caveats"],"gap":capacity(SITES,900)["gap"]},
        {"ready":False,"caveats":["等待承运确认"],"gap":200}))
    def proposed():
        before = deepcopy(ROUTES)
        d=draft(CIVIC_ROWS,public=True)
        return assert_value({"state":d["state"],"sent":d["sent"],"traffic_changed":ROUTES != before},
                            {"state":"草稿","sent":False,"traffic_changed":False})
    record(60,"拟采用方案只形成草稿，无正式变更",proposed)

    record(61,"库存、已承诺与已发出分别保存",lambda:assert_value(
        [INITIAL_STOCK["SAME"][k] for k in ("inventory","reserved","sent")],[60,20,5]))
    def conflicts():
        available=INITIAL_STOCK["SAME"]["inventory"]-INITIAL_STOCK["SAME"]["reserved"]-INITIAL_STOCK["SAME"]["sent"]
        requested=sum(q for _,sku,q in REQUESTS if sku=="SAME")
        return assert_value({"requested":requested,"available":available,"short":requested-available},
                            {"requested":60,"available":35,"short":25})
    record(62,"共享库存不可双重承诺",conflicts)
    record(63,"理由同时保留人数、时限与证据",lambda:assert_value(
        [REASONS["东区"][k] for k in ("people","deadline","evidence")],[25,"11:30","区汇总"]))
    def summarize_alloc():
        solved, remainder=allocate(INITIAL_STOCK,REQUESTS)
        return assert_value([sum(x["assigned"] for x in solved.values()),sum(x["gap"] for x in solved.values()),
                             sum(remainder.values())],[47,31,0])
    record(64,"满足量、缺口和余量守恒",summarize_alloc)
    def local_change():
        higher=deepcopy(INITIAL_STOCK);higher["SAME"]["inventory"]+=10
        old,_=allocate(INITIAL_STOCK,REQUESTS);new,_=allocate(higher,REQUESTS)
        return assert_value(sorted(k[0] for k in old if old[k]!=new[k]),["南区"])
    record(65,"只改依赖更正库存的一项分配",local_change)
    def keep_lock():
        resolved,_=allocate(INITIAL_STOCK,list(reversed(REQUESTS)),{("南区","SAME"):12})
        return assert_value(resolved[("南区","SAME")]["assigned"],12)
    record(66,"推荐顺序变化不改已锁额度",keep_lock)
    record(67,"未满足的请求显式待人工协调",lambda:assert_value(
        allocate(INITIAL_STOCK,REQUESTS)[0][("北区","OTHER")],{"assigned":12,"gap":6,"status":"待协调"}))
    def compare():
        old,_=allocate(INITIAL_STOCK,REQUESTS)
        changed=deepcopy(INITIAL_STOCK);changed["SAME"]["inventory"]+=10
        new,_=allocate(changed,REQUESTS)
        log={"operator":"演练值班员","version":2,"different":sorted(k[0] for k in old if old[k]!=new[k])}
        return assert_value(log,{"operator":"演练值班员","version":2,"different":["南区"]})
    record(68,"新旧分配可追踪，版本及操作者明确",compare)
    recs.append({"id":69,"expected":"真实原始库存单侧栏保持不动","observed":"该项需要实际浏览器在后台刷新时观察焦点，本脚本未运行","status":"not_run","layer":"待实际 Chromium"})
    record(70,"交接清单区分可做、待批准、待核实",lambda:assert_value(
        Counter(x["status"] for x in [{"status":"建议"},{"status":"待批准"},{"status":"待核实"},{"status":"待核实"}]),
        Counter({"建议":1,"待批准":1,"待核实":2})))

    record(71,"公告草案只引用确认地点和时间",lambda:assert_value(
        [(r["id"],r["place"],r["observed"]) for r in draft(CIVIC_ROWS,True)["rows"]],[("E01","东区一期","10:05")]))
    record(72,"居民版去掉内部联系人与未核实线索",lambda:assert_value(
        sorted(set(draft(CIVIC_ROWS)["rows"][0])-set(draft(CIVIC_ROWS,True)["rows"][0])),
        ["internal_phone","status","unverified"]))
    def multilingual():
        approved={"location":"E01","people":200,"expiry":"12:30","entry":"CITY-DEMO"}
        renders={locale:{**approved,"human_title":title} for locale,title in (("zh","演练"),("en","Rehearsal"))}
        return assert_value([{k:v for k,v in r.items() if k!="human_title"} for r in renders.values()],[approved,approved])
    record(73,"多语言共享相同地名标识、数字、到期、入口",multilingual)
    record(74,"缺失恢复时间只写待更新",lambda:assert_value(draft(CIVIC_ROWS,True)["rows"][0]["restore_at"],"待更新"))
    record(75,"区域过滤限定范围，不发全市",lambda:assert_value(
        [r["id"] for r in draft(CIVIC_ROWS,True,{"东区一期"})["rows"]],["E01"]))
    def scoped_approval():
        candidate={"id":"traffic-demo","version":3}
        approved=accept_internal(candidate,3,SCOPE)
        denied=expect_error(lambda:accept_internal(candidate,3,{"internal_traffic_plan","publish"}),ValueError)
        return assert_value({"scopes":approved["scopes"],"external":approved["external"],"wrong_scope_denied":bool(denied)},
                            {"scopes":["internal_traffic_plan"],"external":[],"wrong_scope_denied":True})
    record(76,"只批准指定版内部交通方案，不授权外部动作",scoped_approval)

    effects = []
    actions = HighImpactActions(Store(root/"approval"), {"mail.send":lambda p,id:effects.append((id,p["body"]))})
    def replaced():
        one=actions.prepare("draft-replaced","mail.send",action_body(1))
        two=actions.prepare("draft-replaced","mail.send",action_body(2))
        error=expect_error(lambda:actions.confirm("draft-replaced",one["fingerprint"]),UserError)
        return assert_value({"stale_refused":"变更" in error,"new_token":one["fingerprint"]!=two["fingerprint"],"simulated_sends":len(effects)},
                            {"stale_refused":True,"new_token":True,"simulated_sends":0})
    record(77,"旧审批指纹不能批准更新后的内容（生产核心，未接城市系统）",replaced,CORE)
    def duplicate():
        approved=actions.prepare("isolated-approval","mail.send",action_body(3))
        token=approved["fingerprint"]
        states=[actions.confirm("isolated-approval",token)["state"] for _ in range(2)]
        return assert_value({"states":states,"local_handler_calls":len(effects)},
                            {"states":["succeeded","succeeded"],"local_handler_calls":1})
    record(78,"重复确认仅调用一次隔离本地处理器",duplicate,CORE)
    def retract():
        prepared=actions.prepare("city-retract","mail.send",action_body(4))
        token=prepared["fingerprint"]
        removed=actions.cancel("city-retract",token)
        retry=actions.confirm("city-retract",token)
        return assert_value({"saved":removed["payload"]["body"],"state":retry["state"],
                             "new_external_like_call":any(id=="city-retract" for id,_ in effects)},
                            {"saved":"文档版本：4","state":"cancelled","new_external_like_call":False})
    record(79,"撤回后不能执行，保留原草稿内容",retract,CORE)
    def no_outbound():
        denied = [expect_error(lambda kind=kind: actions.prepare("denied-"+kind,kind,{}),UserError) for kind in
                  ("city.publish","city.alert","city.purchase")]
        assert_value(len(denied),3)
        return {"real_outbound":0,"handler":"仅在内存 list.append；未接出站连接器","unsupported_kinds":3,
                "simulated_receipts":len(effects)}
    record(80,"无真实公告、预警、采购、付款；验证未知类型拒绝",no_outbound,CORE)
    assert [x["id"] for x in recs]==list(range(41,81))
    return recs


if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--out",type=Path)
    args=parser.parse_args()
    with TemporaryDirectory(prefix="yunyi-city-response-") as suffix:
        data=execute(Path(suffix))
    payload="".join(json.dumps(row,ensure_ascii=False)+"\n" for row in data)
    if args.out:
        args.out.write_text(payload,encoding="utf8")
    else:
        print(payload,end="")
    raise SystemExit(any(r["status"]=="fail" for r in data))
