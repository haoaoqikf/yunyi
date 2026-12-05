"""Independent, local reference checks for synthetic HaiLan steps 081–120."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from hashlib import sha256
from itertools import permutations
import json
import sqlite3
from statistics import median
from threading import Barrier, Lock
from time import perf_counter

OUT = []
LAYER = "city_recovery_synthetic_reference"


def check(id, expected, operation):
    try:
        observed = operation()
        status = "partial" if observed == expected else "fail"
    except Exception as error:
        observed = {"error": type(error).__name__, "reason": str(error)}
        status = "fail"
    OUT.append(dict(id=id, expected=expected, observed=observed, status=status, layer=LAYER))


def pending(id, expected, limitation):
    OUT.append(dict(id=id, expected=expected, observed=limitation,
                    status="not_run", layer="actual_application_required"))


@dataclass(frozen=True)
class Event:
    id: str
    revision: int
    observed_at: int
    status: str
    priority: int = 1


class Projection:
    def __init__(self, events=()):
        self.items, self.log, self.seen = {}, [], {}
        self.selection = "原件·供水证据"
        self.jobs, self.approvals, self.sent = {}, {}, []
        self.lock = Lock()
        for event in events:
            self.receive(event)

    def receive(self, event):
        with self.lock:
            key = (event.id, event.revision)
            if key in self.seen:
                return False
            self.seen[key] = event
            self.log.append(event)
            old = self.items.get(event.id)
            if old is None or event.revision > old.revision:
                self.items[event.id] = event
            return True

    def approve(self, key, version, scope):
        if scope != "internal-transport" or version != 7:
            return False
        with self.lock:
            self.approvals.setdefault(key, [version, scope])
            return self.approvals[key] == [version, scope]

    def state(self, cutoff):
        selected = {}
        for event in sorted(self.log, key=lambda revision:revision.revision):
            if event.observed_at <= cutoff:
                selected[event.id] = event.status
        return selected

    def freeze(self):
        return json.dumps({"selection": self.selection, "events": [asdict(e) for e in self.log],
                           "jobs": self.jobs, "approvals": self.approvals, "sent": self.sent}, ensure_ascii=False)

    @classmethod
    def thaw(cls, payload):
        raw = json.loads(payload)
        result = cls(Event(**event) for event in raw["events"])
        result.selection = raw["selection"]
        result.jobs = {id: "interrupted" if state == "running" else state
                       for id, state in raw["jobs"].items()}
        result.approvals, result.sent = raw["approvals"], raw["sent"]
        return result


WATER = Event("water-A", 1, 101, "异常")
BUS = Event("bus-M", 1, 102, "中断", 3)
OTHER = Event("bus-N", 1, 103, "中断", 2)
BEDS = Event("beds-A", 1, 104, "已核实", 2)
SENSOR = Event("sensor-C", 1, 105, "失联", 2)
NOW = Event("bus-M", 2, 112, "已恢复")
WATER_NEW = Event("water-A", 2, 116, "已恢复")
SENSOR_NEW = Event("sensor-C", 2, 117, "已恢复")
BASE = (WATER, BUS, OTHER, BEDS, SENSOR)


def concurrent():
    barrier, view = Barrier(3), Projection()

    def ingest(event):
        barrier.wait(timeout=5)
        view.receive(event)

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(ingest, (BUS, BEDS, SENSOR)))
    return sorted((key, item.status) for key, item in view.items.items())


def priority_filter():
    view = Projection(BASE)
    for i in range(200):
        view.receive(Event(f"minor-{i}", 1, 106, "待回看", 0))
    high = max(view.items.values(), key=lambda event: event.priority).id
    return [high, view.selection, len(view.items)]


def retry_one():
    finished = ["东", "北"]
    calls = Counter({"东":1, "北":1, "南":1})
    try:
        raise RuntimeError("南区受控失败")
    except RuntimeError:
        calls["南"] += 1
        finished.append("南")
    return [dict(calls), sorted(finished)]


def approve_lost_receipt():
    view = Projection(BASE)
    assert view.approve("review-7", 7, "internal-transport")
    assert not view.approve("wrong-version", 6, "internal-transport")
    assert not view.approve("wrong-scope", 7, "external-publish")
    restored = Projection.thaw(view.freeze())
    read_result = restored.approvals["review-7"]
    assert restored.approve("review-7", 7, "internal-transport")
    return [read_result, len(restored.approvals), len(restored.sent)]


def run_fault_orders():
    verdicts = set()
    for order in permutations((BUS, OTHER, NOW, BUS)):
        view = Projection(order)
        assert view.approve("review-7", 7, "internal-transport")
        view.approve("review-7", 7, "internal-transport")
        area = sum((8,6,4))
        remaining = 600+400-300
        verdicts.add((len(view.items), view.items["bus-M"].revision, area, 900-remaining,
                      len(view.approvals), len(view.sent)))
    return sorted(verdicts)


def interrupted():
    view = Projection(BASE)
    view.jobs.update(done="finished", pending="running")
    restore = Projection.thaw(view.freeze())
    return [restore.jobs, len(restore.sent)]


def occupancy():
    counts = [(350,50), (180,30)]
    now = sum(entered-left for entered,left in counts)
    return [now, sum(left for _,left in counts), 900, 1000-now]


def proof_revision():
    items = {3:b"synthetic-old", 5:b"synthetic-correction", 7:b"synthetic-final"}
    view = Projection(BASE)
    assert not view.approve("evidence", 5, "internal-transport")
    assert view.approve("evidence", 7, "internal-transport")
    revision, _ = Projection.thaw(view.freeze()).approvals["evidence"]
    observed = sha256(items[revision]).hexdigest()
    assert observed != sha256(items[5]).hexdigest()
    return [sorted(items), observed, items[revision].decode()]


def scale():
    db = sqlite3.connect(":memory:")
    db.execute("create table tickets(id integer primary key, district integer, minute integer, label text)")
    db.execute("create index tickets_location on tickets(district,minute,id)")
    measurements = []
    for size in (10_000,100_000):
        cursor = db.execute("select coalesce(max(id),0) from tickets").fetchone()[0]
        db.executemany("insert into tickets values(?,?,?,?)",
                       ((i,i % 12,i % 1440,f"样本 {i}") for i in range(cursor+1,size+1)))
        counts = db.execute("select count(*) from tickets").fetchone()[0]
        stages_ms = [[],[],[]]
        for _ in range(11):
            start = perf_counter()
            first = db.execute("select id from tickets order by id limit 50").fetchall()
            stages_ms[0].append((perf_counter()-start)*1000)
            start = perf_counter()
            result = db.execute("select id from tickets where district=4 and minute <=300 order by minute,id limit 50").fetchall()
            stages_ms[1].append((perf_counter()-start)*1000)
            start = perf_counter()
            data = json.dumps(db.execute("select id from tickets where district=4 order by id").fetchall())
            stages_ms[2].append((perf_counter()-start)*1000)
            assert len(first)==len(result)==50 and len(json.loads(data))==(counts+8)//12
        measurements.append({"rows":counts, "page":len(first), "filtered":len(result),
                             "ms_order_first_filter_export":[
                                 {"median":round(median(times),4),"worst_of_11":round(max(times),4)}
                                 for times in stages_ms]})
    visits=[]
    for district, until in ((4,300),(7,920),(4,300),(0,60)):
        query = "select id from tickets where district=? and minute<=? order by minute,id "
        a = db.execute(query+"limit 25 offset 0",(district,until)).fetchall()
        b = db.execute(query+"limit 25 offset 25",(district,until)).fetchall()
        total = db.execute("select count(*) from tickets where district=? and minute<=?",(district,until)).fetchone()[0]
        assert len(set(a+b)) == len(a+b)==50 and total>=50
        visits.append((district, until, total, a[:2]))
    assert visits[0]==visits[2]
    db.close()
    return measurements, [(row["rows"],row["page"],row["filtered"]) for row in measurements], visits


def main():
    check(81,[("beds-A","已核实"),("bus-M","中断"),("sensor-C","失联")],concurrent)
    check(82,["bus-M","原件·供水证据",205],priority_filter)
    check(83,[2,2],lambda: (lambda v:[v.items["bus-M"].revision,len(v.log)])(Projection((BUS,NOW,BUS))))
    check(84,[{"东":1,"北":1,"南":2},["东","北","南"]],retry_one)
    check(85,[[7,"internal-transport"],1,0],approve_lost_receipt)
    pending(86,"离线操作只显示待同步；旧传感器时间保留，禁止显示最新已提交",
            "独立引用索引未接入断线和操作投递，不能证明没有幽灵更新")
    check(87,[5,7,2],lambda: (lambda v:[len(v.items),len(v.log),v.items["bus-M"].revision])(
          Projection((*BASE,WATER,NOW,NOW,SENSOR_NEW))))
    check(88,[{"done":"finished","pending":"interrupted"},0],interrupted)
    pending(89,"另一个任务在前台时，后来结果不抢占", "需要真实任务切换与后台命令迟到")
    check(90,[(2,2,18,200,1,0)],run_fault_orders)
    check(91,["已恢复","中断"],lambda: (lambda v:[v.items[id].status for id in ("bus-M","bus-N")])(Projection((*BASE,NOW))))
    check(92,[{"water-A":"已恢复","water-B":"异常"}]*2,
          lambda: (lambda v:[v.state(120),dict(v.state(120))])(
              Projection((WATER,Event("water-B",1,102,"异常"),WATER_NEW))))
    pending(93,"临时可用仍观察，不能结案","缺少可执行的产品工单关闭语义")
    check(94,[450,80,900,550],occupancy)
    check(95,["反馈-1","反馈-2"],lambda: [id for id,ticket in (("反馈-1","C"),("反馈-2","C"),("反馈-3","D")) if ticket=="C"])
    check(96,{"东":11,"南":18,"北":8},lambda: {key:end-start for key,start,end in (("东",100,111),("南",109,127),("北",110,118))})
    check(97,[False,True],lambda: [all(gates) for gates in ((True,False,True),(True,True,True))])
    check(98,["A","B"],lambda: [id for id,state in (("A","开放"),("B","待批准"),("C","完成")) if state!="完成"])
    check(99,{"事实":["bus-M","water-A"],"未明":["bus-N","beds-A"]},lambda: {
          kind:[id for id,is_verified in [("bus-M",True),("water-A",True),("bus-N",False),("beds-A",False)] if is_verified==verified]
          for kind,verified in (("事实",True),("未明",False))})
    pending(100,"从应急模式退回仍可继续原任务和筛选", "需要真实跨模式恢复")
    check(101,{"open":["A"],"verify":["B"],"approved_unexecuted":["C"]},lambda: {
          state:[id for id,actual in (("A","open"),("B","verify"),("C","approved_unexecuted"),("D","complete")) if actual==state]
          for state in ("open","verify","approved_unexecuted")})
    check(102,[[3,5,7],"0fcb9ad45d29512b001ea9b57e80d59f43404c90d9708c96b675a6990066b2cc","synthetic-final"],proof_revision)
    check(103,["中断","已恢复","异常","已恢复"],lambda: (lambda v:[
          v.state(110)["bus-M"],v.state(120)["bus-M"],v.state(110)["water-A"],v.state(120)["water-A"]])(
              Projection((NOW,WATER_NEW,*BASE))))
    pending(104,"区分计算、人工修订与正式批准的事件签发者","需要真实事件来源和审计记录")
    pending(105,"多角色登录隔离数据和动作","无真实岗位账号体系，不能用模拟角色代替")
    pending(106,"低权限访问在前端和后端均拒绝","无真实岗位资源 ACL")
    pending(107,"临时权限到期后旧链接不能继续使用","无真实岗位到期令牌、后端校验接口")
    check(108,["district","id"],lambda: sorted(set({"id":"fixture","district":"测试区","person":"合成","note":"内部"})
         & {"district","id"}))
    check(109,[[7,"internal-transport"],1,0],approve_lost_receipt)
    pending(110,"结项报告可追溯假设、修订、责任与未结项","需要实际生成物及源记录绑定")
    timings, counts, visits = scale()
    check(111, [(10_000,50,50),(100_000,50,50)],lambda: counts)
    OUT[-1]["observed"]={"samples":timings,"scope":"独立 SQLite，非产品首屏、筛选或导出性能"}
    check(112, True, lambda: len(visits)==4 and visits[0]==visits[2] and visits[0]!=visits[1])
    pending(113,"1440px 实际三栏不遮挡","等待城市场景真实 Chromium")
    pending(114,"820px 面板切换，输入按钮不溢出","等待城市场景真实 Chromium")
    pending(115,"只用键盘：选事件、看证据、返回，焦点正确","需要实际浏览器键盘事件")
    pending(116,"高对比下仍靠文字与图形区分状态","需要浏览器强制颜色与真实 DOM")
    check(117,[[3,18,"HX"],[3,18,"LX"]],lambda: [[len(values),sum(values.values()),next(iter(values))]
          for values in ({"HX":8,"RY":6,"QA":4},{"LX":8,"DA":6,"FT":4})])
    check(118,[(2,2,18,200,1,0)],run_fault_orders)
    check(119,[["43"],False],lambda: (lambda covered:[
          sorted(set(map(str,range(1,121)))-covered.keys()),
          len(covered)==120 and all(value=="pass" for value in covered.values())])(
              {str(i):"partial" for i in range(1,121) if i!=43}))
    check(120,[1,2],lambda: [ {e.id:e for e in (BUS,NOW,BUS)}["bus-M"].revision,
                              Projection((BUS,NOW,BUS)).items["bus-M"].revision])
    assert [row["id"] for row in OUT] == list(range(81,121))
    for record in OUT:
        print(json.dumps(record, ensure_ascii=False, sort_keys=True, allow_nan=False))
    if any(record["status"] == "fail" for record in OUT):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
