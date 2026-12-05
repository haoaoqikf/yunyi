"""Run AI industry acceptance 001–040 without external data or production domain registration.

Business data checks operate on this fictional source set. A partial receipt never counts
as the complete user-facing workflow. Product verifications call real resource/diagram APIs.
"""
from copy import deepcopy
from datetime import date
from decimal import Decimal
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from yunyi_core.chart_schema import KINDS, chart_ok
from yunyi_core.diagram_schema import diagram_issue
from yunyi_core.resources import Resources
from yunyi_core.storage import Store, message

CUT = "2026-06-30"
STAGES = ("宣布", "开工", "并网", "投运")
LAYERS = ("芯片", "内存", "封装", "互连", "数据中心", "电力", "模型", "分发", "应用")
SOURCES = [
    {"id":"A-en","canonical":"A","type":"审计","published":"2026-05-20","period":"2025","region":"海东","currency":"USD","unit":"m","metric":"收入","value":"14","locator":"p.2 / Revenue"},
    {"id":"A-cn","canonical":"A","type":"审计","published":"2026-05-20","period":"2025","region":"海东","currency":"USD","unit":"m","metric":"收入","value":"14","locator":"p.2 / 收入"},
    {"id":"A-news","canonical":"A","type":"转述","published":"2026-05-21","period":"2025","region":"海东","currency":"USD","unit":"m","metric":"收入","value":"14","locator":"段落 4"},
    {"id":"B","canonical":"B","type":"公司指引","published":"2026-06-02","period":"2027","region":"海西","currency":"RMB","unit":"bn","metric":"计划收入","value":"0.11","locator":"表 2 第 7 行"},
    {"id":"C","canonical":"C","type":"正式公告","published":"2026-07-01","period":"2025","region":"海东","currency":"USD","unit":"m","metric":"收入","value":"16","locator":"p.2","supersedes":"A","reason":"收入分类重述"},
    {"id":"D","canonical":"D","type":"推断","published":"2026-06-05","period":"2027","region":"海西","currency":"RMB","unit":"bn","metric":"计划收入","value":None,"locator":"第 3 条"},
    {"id":"E","canonical":"E","type":"公司估计","published":"2026-06-07","period":"2025","region":"海东","currency":"USD","unit":"m","metric":"收入","value":"18","locator":"p.3","scope":"合并关联公司"}
]
PROJECTS = [
    {"id":"P1","company":"F01","hq":"海西","region":"海东","stage":3,"design":100,"output":76,"deliverable":70,"power":72,"rack":68,"orders":(55,9,11),"performance":"A","use":"推理","plan":"2026-02-01","actual":"2026-03-11",
     "events":["2025-04-01","2025-07-04","2026-03-03","2026-03-11"]},
    {"id":"P2","company":"F02","hq":"海东","region":"海南","stage":2,"design":55,"output":None,"deliverable":None,"power":51,"rack":0,"orders":(8,2,5),"performance":"B","use":"训练","plan":"2026-04-14","actual":None,
     "events":["2025-11-01","2026-01-03","2026-05-01"]},
    {"id":"P3","company":"F03","hq":"海东","region":"海西","stage":0,"design":30,"output":None,"deliverable":None,"power":None,"rack":None,"orders":(0,0,4),"performance":"A","use":"推理","plan":"2027-01-01","actual":None,
     "events":["2026-01-01"]},
    {"id":"P4","company":"F04","hq":"海西","region":"海东","stage":3,"design":28,"output":25,"deliverable":20,"power":27,"rack":25,"orders":(12,3,0),"performance":"A","use":"推理","plan":"2025-12-01","actual":"2026-01-15",
     "events":["2024-11-01","2025-04-01","2026-01-02","2026-01-15"]},
    {"id":"P5","company":"F05","hq":"海西","region":"海东","stage":1,"design":None,"output":None,"deliverable":None,"power":None,"rack":None,"orders":(0,0,0),"performance":"B","use":"训练","plan":"2027-03-01","actual":None,
     "events":["2024-12-01","2026-02-07"]},
]
EDGES = [
    {"from":"F01","to":"F02","label":"供货","source":"A","start":"2026-05-01","end":"2027-05-01"},
    {"from":"F01","to":"F02","label":"投资","source":"B","start":"2026-06-01","end":None},
    {"from":"F02","to":"F03","label":"合作","source":None,"start":"2026-06-30","end":None},
    {"from":"F03","to":"F04","label":"供货","source":"E","start":"2026-01-01","end":"2026-01-10"},
]


def check(condition, observed):
    if not condition:
        raise AssertionError(observed)
    return observed


def current_source(rows, end):
    candidates = [r for r in rows if r["published"] <= end]
    retired = {r["supersedes"] for r in candidates if "supersedes" in r}
    return [r for r in candidates if r["canonical"] not in retired]


def dedupe(rows):
    rank = {"审计": 3, "正式公告": 3, "公司指引": 2, "转述": 0}
    result = {}
    for row in rows:
        key = row["canonical"]
        if key not in result or rank.get(row["type"], 1) > rank.get(result[key]["type"], 1):
            result[key] = row
    return result


def migration_case(path):
    """Build a v0021 database, including a stale kind left by the prior implementation."""
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine
    from sqlalchemy.engine import URL

    path.mkdir()
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[3] / "packages/core/migrations"))
    engine = create_engine(URL.create("sqlite", database=str(path / "yunyi.sqlite3")))
    try:
        with engine.begin() as conn:
            cfg.attributes["connection"] = conn
            command.upgrade(cfg, "0021")
            conn.exec_driver_sql("""INSERT INTO resource(id,kind,source,source_key)
                VALUES('39db615c-f739-4e72-a709-093438155462','web','tool','synthetic:url')""")
            conn.exec_driver_sql("""INSERT INTO resource_version
                (id,version,name,media_type,size,digest,path) VALUES
                ('39db615c-f739-4e72-a709-093438155462',1,'旧报告.pdf','application/pdf',0,'old','a'),
                ('39db615c-f739-4e72-a709-093438155462',2,'原始快照.bin','application/octet-stream',0,'new','b')""")
    finally:
        engine.dispose()
    resources = Resources(Store(path))
    identifier = "39db615c-f739-4e72-a709-093438155462"
    actual = [resources.metadata(identifier, i)["kind"] for i in (1, 2)]
    return check(actual == ["pdf", "web"], f"0021→0022：旧版按文件元数据恢复、最新版保留显式 web 类型：{actual}")


def production_case(path):
    resources = Resources(Store(path / "new-db"))
    data = b"%PDF-1.4\nSynthetic evidence for 2025 Q4"
    old = resources.register(data, "source.pdf", source_key="evidence:Q4")
    new = resources.register(b"Revised 2025 Q4 report", "source.txt", source_key="evidence:Q4")
    # Digest equality must not collapse an explicit renderer-kind correction.
    third = resources.register(b"Revised 2025 Q4 report", "source.txt", kind="code", source_key="evidence:Q4")
    with resources.store.connect() as db:
        msg = message(db, "user", "财报来源")
    for ref in (old, new, third):
        resources.attach(msg, ref["id"], ref["version"])
    refs = resources.for_message(msg)
    with resources.store.connect() as db:
        multi = Resources.message_refs(db, [msg])[msg]
    turn = resources.for_turn(msg)
    version_kinds = {x["version"]:x["kind"] for x in refs}
    check(old["id"] == new["id"] == third["id"] and version_kinds == {1:"pdf",2:"document",3:"code"}
          and version_kinds == {x["version"]:x["kind"] for x in multi}
          and version_kinds == {x["version"]:x["kind"] for x in turn}, f"消息与历史引用的版本类型不一致：{refs}")
    retrieved = resources.read(old["id"], 1)
    check(resources.metadata(old["id"], 1)["kind"] == "pdf" and hashlib.sha256(retrieved).hexdigest() == old["digest"],
          "旧版 PDF 的内容摘要或预览类型错误")
    return "同一来源 v1 PDF / v2 文本 / v3 显式代码，三路消息引用各保留版本类型，旧版字节 SHA-256 完全一致"


def main(root):
    receipts = []
    def run(id, expect, assertion, layer="test_fixture", status="partial"):
        try:
            observed = assertion()
        except Exception as error:
            receipts.append(dict(id=id, expected=expect, observed=f"{type(error).__name__}: {error}", status="fail", layer=layer))
        else:
            receipts.append(dict(id=id, expected=expect, observed=observed, status=status, layer=layer))

    def gap(id, expect, observed):
        receipts.append(dict(id=id, expected=expect, observed=observed, status="not_run", layer="product_gap"))

    # Materialize the same typed data in a real file and read it through the public resource layer.
    repo = Resources(Store(root / "sources-db"))
    source_file = root / "fictional-evidence.json"
    source_file.write_text(json.dumps(SOURCES, ensure_ascii=False), encoding="utf-8")
    data = source_file.read_bytes()
    ref = repo.register(data, source_file.name)
    sources = json.loads(repo.read(ref["id"], ref["version"]))
    visible = current_source(sources, CUT)
    selected = dedupe(visible)

    run(1,"新工作台支持按截止日回看",lambda:check({r["id"] for r in visible} == {"A-en","A-cn","A-news","B","D","E"},"截止日排除 7 月修订，6 条原始记录可用"))
    gap(2,"保存并组织三个研究问题","尚未通过实际工作台提交三问并检查长期组织。")
    run(3,"切换未来 12 月、3 年、5 年的范围",lambda:check([int(CUT[:4])+years for years in (1,3,5)] == [2027,2029,2031],"日期基准换算得到 2027/2029/2031；未验证实际界面筛选"))
    gap(4,"保存可证伪的投资判断","尚未执行实际工作台持久存储。")
    gap(5,"每条判断有独立的反证规则","尚未执行实际规则界面。")
    run(6,"样本保留停建、退出和失利案例",lambda:check({p["stage"] for p in PROJECTS} == {0,1,2,3} and any(p["actual"] is None for p in PROJECTS),"包含未投运样本；尚无停建/退出/失利标志，不能算全覆盖"))
    run(7,"明确地区统计边界",lambda:check({p["id"] for p in PROJECTS if p["region"]=="海东"} == {"P1","P4","P5"} and len(PROJECTS)==5,"海东筛选仅返回 P1/P4/P5；全球样本共五条"))
    gap(8,"切换整链、环节、公司尺度","未在 actual desktop 做三层钻取。")
    gap(9,"锁定初始判断与信心供历史回放","本脚本未用应用生命周期验证判断及信心。")
    gap(10,"生成已知/争议/未知三类目录","本脚本未通过实际界面运行。")

    run(11,"资料导入到工作台",lambda:check(data==repo.read(ref["id"],1) and len(sources)==7,"生产资源层已登记并读回 7 条仿真披露；未验证全部年报/项目公告/财报格式"),"product_resource_and_fixture")
    run(12,"保留来源、发布日期、时期与范围",lambda:check(all({"id","published","period","region"} <= row.keys() for row in sources),"7/7 有声明字段，日期、时期和地区在 JSON 读回后未变"),"product_resource_and_fixture")
    run(13,"区分审计、指引、转述与推论",lambda:check({"审计","公司指引","转述","推断"} <= set(Counter(r["type"] for r in visible)),"四类样本保留独立来源等级，没有把 A-news 转述当 A-en 原文"))
    run(14,"聚合同一公告的语言版本及新闻转述",lambda:check(selected["A"]["type"]=="审计" and len(visible)-len(selected)==2,"A 三条同公告合并为一条，保留审计原件，减少 2 个重复记录"))
    run(15,"新旧披露均可追溯，旧版保留原预览",lambda:production_case(root)+"；"+migration_case(root/"old-db"),"product_core_database")
    rate = Decimal("7.1")
    def normalized(row):
        amount = Decimal(row["value"]) * {"m":Decimal(1),"bn":Decimal(1000)}[row["unit"]]
        return amount * (rate if row["currency"]=="USD" else Decimal(1))
    run(16,"保留原币种并归一化规模（测试汇率 7.1）",lambda:check((normalized(selected["A"]),normalized(selected["B"]))==(Decimal("99.4"), Decimal("110.00")) and selected["A"]["value"]=="14","14 百万美元→99.4 百万人民币；0.11 十亿人民币→110 百万人民币；原始 14 保留"))
    line = {"kind":"line","categories":["2025","2026","2027"],"series":[{"label":"实际","values":[14,None,None]},{"label":"计划","values":[None,None,18]}]}
    run(17,"未披露值不能变为零，计划与实绩分开",lambda:check(selected["D"]["value"] is None and chart_ok(line),"D 为 null；生产图表校验接受实绩 14/空/空、计划 空/空/18 的分列输入。未检查浏览器视觉样式"),"product_chart_contract_and_fixture")
    run(18,"并存冲突数据与口径",lambda:check({(r["value"],r.get("scope")) for r in (selected["A"],selected["E"])}=={("14",None),("18","合并关联公司")},"保留 14（原口径）与 18（含关联公司）；未选择一条覆盖另一条"))
    run(19,"点击数据可回到原文页码/行/段落",lambda:check(selected["A"]["locator"] == "p.2 / Revenue" and selected["B"]["locator"] == "表 2 第 7 行" and next(r for r in sources if r["id"]=="A-news")["locator"]=="段落 4","三个定位字段完整读出，版本引用见 015；未验证真实 UI 自动跳转。"),"product_resource_and_fixture")
    run(20,"截止日后的披露不可进入结论",lambda:check("C" not in selected and dedupe(current_source(sources,"2026-07-02"))["C"]["supersedes"]=="A" and "A" not in dedupe(current_source(sources,"2026-07-02")),"6 月 30 看 A=14；7 月 2 看更正 C=16，并可追溯更正理由"))
    run(21,"独立展开九层 AI 产业链",lambda:check(len(set(LAYERS))==9 and LAYERS[0]=="芯片" and LAYERS[-1]=="应用","九层标签唯一、无跨层混并；未验证整个图的 UI 交互"))
    nodes = [{"id":f"F{i:02}","label":f"企业{i}"} for i in range(1,5)]
    diagram = {"kind":"architecture","nodes":nodes,"edges":[{k:e[k] for k in ("from","to","label")} for e in EDGES]}
    def diagram_case():
        issue = diagram_issue(diagram)
        check(issue is None, f"生产验证拒绝不同标签的同端点连线：{issue}")
        dup = deepcopy(diagram)
        dup["edges"].append({**dup["edges"][0],"label":" 供货 "})
        check("重复" in (diagram_issue(dup) or ""), "同端点同标签未被去重")
        flow = {**diagram, "kind":"flow"}
        check("重复" in (diagram_issue(flow) or ""), "架构图变更意外改变流程图边规则")
        invalid = deepcopy(diagram)
        invalid["edges"][0]["to"]="不存在"
        check("引用" in (diagram_issue(invalid) or ""), "不存在的目标节点没有被拒绝")
        return "生产架构图验证接纳 F01→F02「供货」及「投资」；相同标签与悬空节点拒绝；普通流程图原规则不变"
    run(22,"同向供货、投资显示成不同关系",diagram_case,"product_diagram_validation")
    run(23,"展开一家公司在不同环节的角色",lambda:check({e["label"] for e in EDGES if e["from"]=="F01"}=={"供货","投资"},"F01 同时为供方、投资方；未验证点击展开"))
    run(24,"多业务公司不会被整体归入单环节",lambda:check(len([p for p in PROJECTS if p["company"]=="F01"])==1 and len({e["label"] for e in EDGES if e["from"]=="F01"})==2,"公司身份与角色一对多；未覆盖业务收入来源拆分"))
    def edge_provenance():
        active=[e for e in EDGES if e["start"] <= CUT and (e["end"] is None or CUT <= e["end"])]
        return check(len(active)==3 and sum(not e["source"] for e in active)==1,"有效关系 3 条，1 条待核实，1 条到期不纳入；未验证边上证据 UI")
    run(25,"关系有有效期和证据，缺证据保留待核实",edge_provenance)
    run(26,"地理项目不使用公司总部坐标",lambda:check(PROJECTS[0]["region"]!=PROJECTS[0]["hq"] and "map" not in KINDS,"P1 实地海东、总部海西。生产原生 chart schema 无地理地图类型；未将抽象位置图冒充地图"),"product_contract_gap_and_fixture")
    run(27,"分别筛选宣布、开工、并网、投运",lambda:check(dict(Counter(STAGES[p["stage"]] for p in PROJECTS))=={"宣布":1,"开工":1,"并网":1,"投运":2},"分组计数 1/1/1/2；显示层尚未逐个操作"))
    run(28,"地区容量比较同时显示承载条件",lambda:check([(p["region"],p["power"],p["rack"]) for p in PROJECTS[:2]]==[("海东",72,68),("海南",51,0)],"同为项目，P1 供电/上线设备 72/68，P2 为 51/0；比较不只看项目数"))
    run(29,"识别不重合的供应及客户集中",lambda:check(Counter(e["from"] for e in EDGES).most_common(1)[0][0]=="F01" and Counter(e["to"] for e in EDGES).most_common(1)[0][0]=="F02","供给关系集中 F01，客户端集中 F02；无真实采购量权重，结论只针对样本"))
    run(30,"点关键节点只展开相关路径",lambda:check({next(v for v in (e["from"],e["to"]) if v!="F02") for e in EDGES if "F02" in (e["from"],e["to"])}=={"F01","F03"},"F02 邻居仅 F01、F03，非相邻 F04 不入投影；未验证实际点击折叠"))
    supply = {"芯片":[82,72],"HBM":[60,52],"封装":[45,40],"互连":[30,29]}
    run(31,"分供应环节记录公布产能和实际交付约束",lambda:check(set(supply)=={"芯片","HBM","封装","互连"} and min(vals[1] for vals in supply.values())==29,"四类同样例口径下，互连可交付 29 为最小；仅为合成数据"))
    incompatible={"kind":"line","categories":["一季","二季"],"series":[{"label":"容量","unit":"MW","values":[100,110]},{"label":"设备","unit":"张","values":[10,20]}]}
    run(32,"名义产能与实际交付分别核对，跨量纲不共轴",lambda:check((PROJECTS[0]["design"],PROJECTS[0]["output"],PROJECTS[0]["deliverable"])==(100,76,70) and not chart_ok(incompatible),"P1=100/76/70，生产图表校验拒绝 MW 和张混一个数轴"),"product_chart_contract_and_fixture")
    run(33,"区分订单、积压和意向",lambda:check(tuple(map(sum,zip(*(p["orders"] for p in PROJECTS))))==(75,14,20),"样本分开总计签单 75 / 积压 14 / 意向 20，不相加作需求"))
    run(34,"区分设计容量、可用供电和在线",lambda:check(tuple(PROJECTS[0][field] for field in ("design","power","rack"))==(100,72,68),"P1 独立标记设计 100、供电 72、已上线 68"))
    def timing():
        for p in PROJECTS:
            dates = list(map(date.fromisoformat,p["events"]))
            check(dates==sorted(set(dates)) and len(dates)==p["stage"]+1,p["id"])
        return "五项目阶段只向前顺序发生；P2 并网但没有投运日期"
    run(35,"时间轴验证各里程碑顺序",timing)
    run(36,"区分迟出货是否会改变交付",lambda:check(min(80,72)==min(75,72)==72 and min(65,72)==65,"合成基准供电 72；出货从 80 到 75 不减少交付，跌到 65 才减少 7"))
    run(37,"比较原投产承诺和真实投运日期",lambda:check([(p["id"],(date.fromisoformat(p["actual"])-date.fromisoformat(p["plan"])).days) for p in PROJECTS if p["actual"]]==[("P1",38),("P4",45)],"P1 晚 38 天、P4 晚 45 天，未投运项目不计为按期"))
    run(38,"地区集中度同时报告未披露量",lambda:check(sum(p["deliverable"] or 0 for p in PROJECTS if p["region"]=="海东")==90 and sum(p["deliverable"] is None for p in PROJECTS)==3,"已披露海东量 90，另有三个项目未披露，已知分母不代替全局"))
    run(39,"不同性能与用途不可硬并",lambda:check(set((p["performance"],p["use"]) for p in PROJECTS)=={("A","推理"),("B","训练")} and not chart_ok(incompatible),"A/推理与 B/训练独立并保留原口径；浏览器原生校验拒绝共轴异单位"),"product_chart_contract_and_fixture")
    run(40,"供给看板增量能回到具体项目",lambda:check({p["id"]:p["deliverable"] for p in PROJECTS if p["deliverable"] is not None}=={"P1":70,"P4":20},"可交付汇总 90 可拆到 P1=70、P4=20；未验证从看板回跳"))
    assert [r["id"] for r in receipts] == list(range(1,41))
    return receipts


if __name__ == "__main__":
    with TemporaryDirectory(prefix="yunyi-ai-evidence-") as root:
        rows=main(Path(root))
    payload="\n".join(json.dumps(row,ensure_ascii=False) for row in rows)+"\n"
    if len(sys.argv)>1:
        Path(sys.argv[1]).write_text(payload,encoding="utf-8")
    else:
        print(payload,end="")
    if any(row["status"]=="fail" for row in rows):
        sys.exit(1)
