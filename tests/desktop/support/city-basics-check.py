"""Sea Haze City 001–040: deterministic reference checks, not browser acceptance."""
from __future__ import annotations

import argparse
from base64 import b64encode
from collections import Counter, defaultdict
from copy import deepcopy
import csv
from io import StringIO
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from time import perf_counter, sleep
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[3]
DISTRICTS = tuple(zip(
    ("东区", "南区", "北区", "西区", "海滨区", "新城", "河口区", "山前区", "工坊区", "枫林区", "港北区", "莲湖区"),
    (1_400_000, 1_300_000, 1_200_000, 1_100_000, 1_050_000, 1_040_000, 1_020_000, 980_000, 970_000, 950_000, 920_000, 870_000), strict=True,
))
DATE = "2027-07-16"
EVENTS = (
    {"key":"e-01", "area":"东区", "place":"样本路口", "time":"06:45", "kind":"供水", "value":0, "source":"热线", "rev":1},
    {"key":"e-01", "area":"东区", "place":"样本路口", "time":"06:45", "kind":"供水", "value":0, "source":"区平台", "rev":1},
    {"key":"e-02", "area":"东区", "place":"样本路口", "time":"07:01", "kind":"公交", "value":12, "source":"交通", "rev":1},
    {"key":"e-03", "area":"南区", "place":"样本街", "time":"06:59", "kind":"供水", "value":None, "source":"供水", "rev":1},
)
TICKETS = (
    {"id":"T01", "area":"东区", "zone":"合成区块-A", "fault":"water-1", "kind":"供水", "urgent":False, "unit":"供水", "line":2},
    {"id":"T02", "area":"东区", "zone":"合成区块-A", "fault":"water-1", "kind":"供水", "urgent":False, "unit":"供水", "line":3},
    {"id":"T03", "area":"南区", "zone":None, "fault":"water-2", "kind":"供水", "urgent":True, "unit":"供水", "line":4},
    {"id":"T04", "area":"北区", "zone":"合成区块-B", "fault":"bus-1", "kind":"公交", "urgent":True, "unit":"交通", "line":5},
)
STATE = {"供水":["正常","检修","异常","未知"], "学校":["正常上课","临时停课","待确认"]}


def check(condition, observed):
    if not condition:
        raise AssertionError(observed)
    return observed


def merged(rows):
    result = {}
    for row in rows:
        key = row["key"]
        current = result.setdefault(key, {**row, "sources": set(), "rejected": []})
        if row["rev"] > current["rev"]:
            current.update(row)
        elif row["rev"] < current["rev"]:
            current["rejected"].append(row["rev"])
        elif current["value"] != row["value"]:
            current["conflict"] = sorted((current["value"], row["value"]))
        current["sources"].add(row["source"])
    return result


def pdf_revisions(path):
    from yunyi_core.resources import Resources
    from yunyi_core.storage import Store
    resource = Resources(Store(path))
    def blob(title):
        objects = (
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << >> >>",
            f"<< /Title ({title}) >>".encode("ascii"),
        )
        data = bytearray(b"%PDF-1.4\n")
        offsets = []
        for idx, body in enumerate(objects, 1):
            offsets.append(len(data))
            data.extend(f"{idx} 0 obj\n".encode("ascii") + body + b"\nendobj\n")
        xref = len(data)
        data.extend(b"xref\n0 5\n0000000000 65535 f \n")
        for offset in offsets:
            data.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
        data.extend(f"trailer\n<< /Size 5 /Root 1 0 R /Info 4 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode("ascii"))
        return bytes(data)
    first, second = blob("synthetic issue v1"), blob("synthetic issue v2")
    v1 = resource.register(first, "数据简报.pdf", source_key="fictional:city:shift")
    v2 = resource.register(second, "数据简报.pdf", source_key="fictional:city:shift")
    snapshots = [resource.read(v1["id"], version, 0, 4_000_000) for version in (1,2)]
    return check(v1["id"] == v2["id"] and v2["version"] == 2 and snapshots == [first, second] and first != second,
                 "生产 Resources 读取两个同名 PDF 修订，字节分别与旧版和新版完全一致；未点桌面原件入口")



def pagination(path):
    """Materialize all 100K rows; fetch only 50 rows per indexed page."""
    start = perf_counter()
    db = sqlite3.connect(str(path))
    try:
        db.execute("CREATE TABLE ticket(id INTEGER PRIMARY KEY, district INTEGER, kind INTEGER)")
        db.executemany("INSERT INTO ticket VALUES(?,?,?)", ((i,i%12,(i//12)%5) for i in range(1,100_001)))
        db.execute("CREATE INDEX ticket_filter ON ticket(district,kind,id)")
        db.commit()
        setup = perf_counter()-start
        query = "SELECT id FROM ticket WHERE district=? AND kind=? AND id>? ORDER BY id LIMIT ?"
        def page(after):
            return [r[0] for r in db.execute(query, (2,3,after,50))]
        tick = perf_counter()
        one = page(0)
        two = page(one[-1])
        elapsed = perf_counter()-tick
        details = db.execute("EXPLAIN QUERY PLAN " + query, (2,3,0,50)).fetchone()[3]
        total = db.execute("SELECT COUNT(*) FROM ticket").fetchone()[0]
        return check(total==100_000 and len(one)==len(two)==50 and max(one)<min(two) and "ticket_filter" in details,
                     f"SQLite 真实写入 {total} 条，建索引约 {setup*1000:.1f} ms；两页各 50 条，查询约 {elapsed*1000:.2f} ms，索引命中且无重复。未测产品首页流量。")
    finally:
        db.close()


def projection_boundary(path):
    """Registered producer sends raw SQL NULL; must not poison strict app protocol."""
    from jsonschema import Draft7Validator
    from yunyi_core.resources import Resources
    from yunyi_core.storage import Store
    from yunyi_core.supply_analysis import SupplyAnalyses
    schema = json.loads((ROOT/"packages/protocol/schemas/v1.json").read_text(encoding="utf-8"))
    validator = Draft7Validator({"definitions":schema["definitions"],"$ref":"#/definitions/structuredAnalysis"})
    db = Store(path)
    domain = SimpleNamespace(TITLE="边界演练", COLS=(("n","数量"),), SUPPORTED={".csv"},
        matches=lambda _:True, initial_selection=lambda _:{},
        project=lambda *_:{"rows":[{"key":"raw-null","values":{"n":None},"evidence":[]}],"summary":"合成"})
    core = SupplyAnalyses(db,Resources(db),None,lambda *_:None,{"city_probe":domain})
    try:
        core.from_chat("合成记录",files=[{"name":"probe.csv","content_base64":b64encode(b"x,y").decode()}])
        for _ in range(200):
            snap = core.snapshot()[0]
            if snap["status"] != "loading":
                break
            sleep(.01)
        assert snap["status"] != "loading", "core never settled"
        error = next(validator.iter_errors(snap), None)
        if error:
            raise AssertionError(f"核心持久化非法工作台：状态 {snap['status']}，导出 {bool(snap.get('export'))}，位置 {list(error.absolute_path)}")
        check(snap["status"] == "failed" and "工作台结果格式无效" in snap["summary"] and not snap.get("export"),
              "非法业务输出应变成可校验的失败卡片，并且不生成下载")
        return "真实生产核心隔离非法空值投影，保留可通过协议的失败卡片、无下载；不替代城市完整视图的空值验证。"
    finally:
        core.close()


def run_cases(path):
    receipts=[]
    def run(i, expected, job, layer="reference-synthetic"):
        try:
            value=job()
        except Exception as e:
            receipts.append(dict(id=i,expected=expected,observed=f"{type(e).__name__}: {e}",status="fail",layer=layer))
        else:
            receipts.append(dict(id=i,expected=expected,observed=value,status="partial",layer=layer))
    amounts=dict(DISTRICTS)
    run(1,"启动交接工作台显示演练日期、1280 万人口、12 个区",
        lambda:check(len(amounts)==12 and sum(amounts.values())==12_800_000,
                     f"合成基础表 {DATE}：{len(amounts)} 区、常住人口 {sum(amounts.values()):,}；不含 UI 检查"))
    run(2,"区级常住人口和日间人口分开汇总",
        lambda:check(sum(amounts.values())==12_800_000 and sum(a+2000 for a in amounts.values())==12_824_000,
                     "常住 12,800,000，另算日间 12,824,000，两个口径分开"))
    run(3,"07:00 结算，07:01 进入下一班",
        lambda:check({e["key"] for e in EVENTS if e["time"]<="07:00"}=={"e-01","e-03"} and
                     {e["key"] for e in EVENTS if e["time"]>"07:00"}=={"e-02"},
                     "06:59 纳入，07:01 公交事件排到新班"))
    tasks=[{"id":"T7","owner":"供水","due":"10:00","state":"待核实"},{"id":"T8","owner":"交通","due":"09:00","state":"处理中"}]
    run(4,"遗留交接事项包含责任、截止、最新状态",
        lambda:check(all(x["owner"] and x["due"] and x["state"] for x in tasks),"2 项遗留，每项均有部门/期限/最新状态"))
    old,new={"交通":3,"供水":5,"环卫":1},{"交通":3,"供水":7,"环卫":1}
    run(5,"只提示实质变化",
        lambda:check({k:new[k]-v for k,v in old.items() if new[k]!=v}=={"供水":2},"只显示供水 +2；交通与环卫均不重复告警"))
    run(6,"异常数字和点击后的清单可对账",
        lambda:check(len(merged(EVENTS))==3 and sorted(merged(EVENTS))==["e-01","e-02","e-03"],
                     "4 条来源、3 个异常编号，详情清单正好 3 条；未测点击动作"))
    run(7,"地区筛选与可恢复全市视图",
        lambda:check(len({e["key"] for e in EVENTS if e["area"]=="东区"})==2 and len(merged(EVENTS))==3,
                     "东区 2 个唯一异常；恢复无筛选得全市 3 个"))
    sources={"交通":"06:30","供水":"05:40","医疗":"06:45","环卫":"06:15"}
    run(8,"各来源显示时点及过期标记",
        lambda:check([k for k,v in sources.items() if v<"06:00"]==["供水"],"07:00 核对四来源，只有供水过期"))
    def source_line():
        data="id,pop\nE,1400000\nS,1300000\n"
        f=StringIO(data)
        row=list(csv.DictReader(f))[1]
        return check(row["id"]=="S" and row["pop"]=="1300000", "CSV 原始物理第 3 行是南区 1300000；未点击浏览器来源")
    run(9,"借晨报追溯原始文件特定行",source_line)
    def restart_state():
        db=sqlite3.connect(path/"shift.sqlite")
        db.execute("CREATE TABLE shift(id INTEGER PRIMARY KEY,district TEXT)")
        db.execute("CREATE TABLE item(id TEXT PRIMARY KEY,shift INTEGER)")
        db.execute("INSERT INTO shift VALUES(7,'东区')")
        db.execute("INSERT INTO item VALUES('T7',7)")
        db.commit();db.close()
        with sqlite3.connect(path/"shift.sqlite") as db:
            saved=db.execute("SELECT id,district, (SELECT count(*) FROM item WHERE shift=shift.id) FROM shift").fetchall()
        return check(saved==[(7,"东区",1)],"真的关闭重开参考库，班次 7、东区、1 条待办；不是应用重启")
    run(10,"关闭再打开恢复班次和已选区，任务不重复",restart_state)
    def import_independent():
        files={"交通":"[3,5]","供水":"[4","医疗":"[0,2]","环卫":"[1]"}
        good,failed={},[]
        for k,data in files.items():
            try: good[k]=json.loads(data)
            except ValueError: failed.append(k)
        return check(len(good)==3 and failed==["供水"],"四份独立解析，只有坏供水文件失败")
    run(11,"四类导入一份坏文件不影响其余三类",import_independent)
    run(12,"同名 PDF 按版本区分且旧记录仍打开旧版",lambda:pdf_revisions(path/"pdf"),"production-resource-api")
    run(13,"相同事件保留两个来源但计一个事件",
        lambda:check(merged(EVENTS)["e-01"]["sources"]=={"区平台","热线"},"e-01 合成进件重复去除一条，来源仍有 2 个"))
    run(14,"同地点不同时间的独立事件不能误并",
        lambda:check(len([x for x in merged(EVENTS).values() if x["place"]=="样本路口"])==2,
                     "相同地址的 e-01 和 e-02 仍是两个事件"))
    revision={**EVENTS[2],"rev":2,"value":25}
    run(15,"更正交通延误且旧版可查",
        lambda:check(merged((*EVENTS,revision))["e-02"]["value"]==25 and EVENTS[2]["value"]==12,
                     "当前更正为 25，历史源仍为 12"))
    run(16,"后到旧修订不覆盖已确认版本",
        lambda:check(merged((revision,EVENTS[2]))["e-02"]["rejected"]==[1] and merged((revision,EVENTS[2]))["e-02"]["value"]==25,
                     "迟到 rev1 标出，保留 rev2=25"))
    run(17,"互相矛盾的来源并列，不杜撰平均",
        lambda:check(merged((EVENTS[2],{**EVENTS[2],"value":37,"source":"替代统计"}))["e-02"]["conflict"]==[12,37],
                     "同一修订同时有 12/37 两数和两个来源，不取平均"))
    def null_not_zero():
        model=[{"label":"实报","raw":0},{"label":"未报","raw":None}]
        wire=json.loads(json.dumps(model))
        cell=["未报" if x["raw"] is None else str(x["raw"]) for x in wire]
        check(cell==["0","未报"] and wire[0]["raw"]==0 and wire[1]["raw"] is None,"零和未知值区分")
        return "合成原始 JSON 的 0/null 和显示文本 0/未报不同；"+projection_boundary(path/"invalid")
    run(18,"真实零值和缺失值在出图、清单、导出中不同",null_not_zero,"reference-and-production-contract")
    def stale():
        older={"count":19,"fresh":False,"last":"06:31"}
        reconnect={**older,"connected":True}
        new={**reconnect,"fresh":True,"count":20,"last":"07:02"}
        return check(not reconnect["fresh"] and reconnect["count"]==19 and new["fresh"],"连接恢复但无数据时保留 19 并标旧，新数据 20 到达才解除")
    run(19,"失联保留最后确认值，新数据解除时效标记",stale)
    def selective_retry():
        files={"交通":"[]","供水":"{","医疗":"[]","环卫":"[]"}
        done,attempts={},Counter()
        def load(k):
            attempts[k]+=1
            try: done[k]=json.loads(files[k])
            except ValueError: done[k]="invalid-json"
        for k in files: load(k)
        rejected=done["供水"]
        files["供水"]="[42]"; load("供水")
        return check(rejected=="invalid-json" and done["供水"]==[42] and attempts=={"交通":1,"供水":2,"医疗":1,"环卫":1},
                     f"损坏原因是非法 JSON，只重试供水；各来源尝试 {dict(attempts)}")
    run(20,"修复源文件只重试该文件",selective_retry)
    run(21,"10 万工单可筛可分页，不把全部详情给首页",lambda:pagination(path/"tickets.sqlite"),"reference-sqlite-measured")
    run(22,"地图/列表用同一时间范围，未定位单列",
        lambda:check(sum(x["zone"] is None for x in TICKETS)==1 and len(TICKETS)==4,"总 4、可定位 3、未定位 1；未测地图"))
    run(23,"按供水筛选同步影响地区和清单",
        lambda:check(Counter(x["area"] for x in TICKETS if x["kind"]=="供水")=={"东区":2,"南区":1},
                     "供水 3 条＝东 2、南 1；未测多组件同步"))
    run(24,"同一故障多位居民报修，投诉数和故障数分别准确",
        lambda:check(sum(x["fault"]=="water-1" for x in TICKETS)==2 and len({x["fault"] for x in TICKETS if x["fault"]=="water-1"})==1,
                     "样本 2 次投诉，聚合为 1 个故障"))
    run(25,"紧急与数量分开排序",
        lambda:check(len([x for x in TICKETS if x["fault"]=="water-1"])>len([x for x in TICKETS if x["fault"]=="water-2"]) and
                    [x["urgent"] for x in TICKETS if x["fault"]=="water-2"]==[True],
                    "water-1 数量最大却不紧急，water-2 一条但紧急"))
    fields={"id":"T03","kind":"供水","phone":"SYNTH-TEL","door":"SYNTH-DOOR","comment":"SYNTH-INTERNAL"}
    view=lambda source, allowed:{k:source[k] for k in allowed}
    run(26,"市级概览不露个人详情，授权岗位只看最小信息",
        lambda:check(set(view(fields,("id","kind")))=={"id","kind"} and "door" not in view(fields,("id","kind","phone")),
                     "合成投影总览无 phone/door/comment；未授权的生产读取未测试"))
    def reassignment():
        staged=deepcopy(TICKETS)
        item=staged[0]
        audit={"from":item["unit"],"to":"交通"}
        item["unit"]=audit["to"]
        return check(Counter(x["unit"] for x in staged)=={"供水":2,"交通":2} and audit=={"from":"供水","to":"交通"},
                     "供水待办从 3 变 2，交通从 1 变 2，参考审计保留前后")
    run(27,"转派减原部门待办并记前后责任",reassignment)
    def role_boundary():
        roles = {"供水": "owner", "交通": "partner", "环卫": "external"}
        rules = {"owner": {"update", "close"}, "partner": {"update"}, "external": set()}
        verbs = ("update", "close")
        projected = {actor: [v for v in verbs if v in rules[role]] for actor,role in roles.items()}
        return check(projected == {"供水":["update", "close"], "交通":["update"], "环卫":[]},
                     "参考角色策略允许主责更新和关闭、协作只更新、无关部门均禁止；未测产品执行授权")
    run(28,"主责和协作关闭权限不混淆",role_boundary)
    def reopen():
        history=[("08:00","打开"),("10:00","关闭"),("11:00","再次报告")]
        return check(history[1][1]=="关闭" and history[-1][1]=="再次报告","前次 10:00 结案仍保留，11:00 再反映形成后续状态")
    run(29,"反复问题重开且保留旧处理过程",reopen)
    def public_export():
        raw=json.dumps(view(fields,("id","kind")),ensure_ascii=False)
        return check(not any(x in raw for x in ("SYNTH","phone","door","comment")),"参考导出 JSON 仅 id/kind，未测实际公开附件")
    run(30,"公开简报排除电话门牌内部备注",public_export)
    trip=(("公交A","上行",142),("公交A","下行",78),("地铁B","上行",913),("地铁B","下行",606))
    run(31,"早高峰客流线路与方向独立",
        lambda:check({(mode,d):n for mode,d,n in trip}[("公交A","上行")]==142 and
                     sum(n for mode,d,n in trip if d=="上行")==1055,
                     "公交A上行 142；合计上行 1055 未混入下行"))
    def hospital():
        source={"facility":"合成病区","capacity":126,"stamp":"07:00","record":"禁止进入公开测试源字段"}
        return check(set(view(source,("facility","capacity","stamp")))=={"facility","capacity","stamp"},"输出仅机构、容量、时点；未读取任何真实患者数据")
    run(32,"医院仅展示机构容量与更新时间",hospital)
    run(33,"供水状态四项分别展示",
        lambda:check(len(set(STATE["供水"]))==4,"参考枚举为 正常/检修/异常/未知"))
    def sanitation():
        completed=8; primary=10; standby=2
        return check(completed/primary==.8 and completed/(primary+standby)!=.8,"执行 8、确认计划 10、备选 2 排除，完成率 80%")
    run(34,"清运完成率分母不计备选方案",sanitation)
    run(35,"学校正常/停课/待确认可过滤",
        lambda:check(Counter(STATE["学校"])=={"正常上课":1,"临时停课":1,"待确认":1},"三个参考状态分组各一；未测实际筛选"))
    centers=[("社区甲","07:00–20:00",True,"开放"),("社区乙","08:00–18:00",None,"报满")]
    run(36,"社区服务点区分开放、无障碍与报满",
        lambda:check(centers[0][1]!=centers[1][1] and centers[0][2] is True and centers[1][2] is None and centers[1][3]=="报满",
                     "两处开放时段分开；乙无障碍未知且报满"))
    run(37,"暂时可用不可当已结案",
        lambda:check([x for x in (("东区",30,"暂时可用"),("南区",90,"已结案")) if x[2]=="已结案"]==[("南区",90,"已结案")],
                     "同分钟口径下仅南区 90 分钟计为结案，东区 30 分钟仍未结案"))
    run(38,"部门汇总失败隔离且只重试失败分支",selective_retry)
    def slow_query():
        from concurrent.futures import ThreadPoolExecutor
        from threading import Event
        gate=Event()
        def hold():
            assert gate.wait(2)
            return "完成慢项"
        with ThreadPoolExecutor(max_workers=2) as pool:
            slow=pool.submit(hold); fast=pool.submit(lambda:"快项先完成")
            try:
                observed=fast.result(timeout=1)
                return check(not slow.done() and observed=="快项先完成","参考两个真实线程：快项输出时慢项仍等待；未测浏览器输入框")
            finally: gate.set()
    run(39,"慢查询不阻塞已完成分支和输入",slow_query)
    def baseline():
        base={"shift":7,"traffic":42,"supply":"正常"}
        snapshot=json.dumps(base,sort_keys=True)
        after={**base,"traffic":105,"supply":"异常"}
        return check(json.loads(snapshot)==base and after!=base,"基线交通 42、供水正常；暴雨版本交通 105、供水异常，基线仍不变")
    run(40,"应急状态不改写日常运营基线",baseline)
    assert [r["id"] for r in receipts] == list(range(1,41))
    return receipts


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path)
    args=parser.parse_args()
    with TemporaryDirectory(prefix="yunyi-city-basics-") as root:
        receipts=run_cases(Path(root))
    report="".join(json.dumps(r,ensure_ascii=False)+"\n" for r in receipts)
    if args.out: args.out.write_text(report,encoding="utf-8")
    else: print(report,end="")
    if any(r["status"]=="fail" for r in receipts):
        raise SystemExit(1)
