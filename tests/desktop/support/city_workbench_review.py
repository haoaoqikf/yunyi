"""Local fixture adapter only. No real dispatch, announcements or authorization."""
import csv
import io
import json

from yunyi_core.errors import UserError
from yunyi_core.supply_analysis import _evidence

TITLE = "海岚市值班工作台"
SUPPORTED = {".json", ".pdf", ".csv"}
COLS = (("district", "区"), ("population", "常住人口"), ("impact", "确认影响片区"), ("reported", "新增报告"))
ACTION_LABELS = {"adopt_internal": "批准内部方案", "filter_district": "按区筛选",
                 "retry_water": "重试供水摘要", "retry_chart": "重试图表", "next_ticket": "查看下一页工单", "filter_water_ticket": "筛选水务工单"}


def matches(text):
    return "海岚市演练" in text


def initial_selection(_text):
    return {"district": "", "sources": [], "confirmed": False, "forecast": False, "need": 0,
            "decision": False, "plan": 0, "water": "正常", "bus": "中断", "hold": False,
            "bad_chart": False, "bad_row": False, "draft": False, "held": False}


def followup(text, prior, _snapshot):
    if text == "播报降雨预报":
        return {**prior, "forecast": True}
    if text in {"录入积水通报：热线", "录入积水通报：区平台"}:
        name = text.split("：")[1]
        sources = sorted(set(prior["sources"]) | {name})
        return {**prior, "sources": sources}
    if text in {"核实 RAIN01 积水", "核实 RAIN42 积水"}:
        if not prior["sources"]:
            raise UserError("还没有演练现场证据。")
        return {**prior, "confirmed": text.split()[1]}
    if text == "录入已被取代的降雨通报":
        return prior
    if text == "预计新增 900 人":
        return {**prior, "need": 900}
    if text in {"拟定内部交通方案", "修订内部交通方案"}:
        return {**prior, "plan": prior["plan"] + 1, "decision": False, "draft": True}
    if text == "启动一项尚未完成的汇总":
        return {**prior, "hold": True}
    if text == "重试本版汇总":
        return {**prior, "hold": False}
    if text == "演练供水摘要失败":
        return {**prior, "water": "待重试"}
    if text == "查看十万条工单":
        return {**prior, "ticketPage": 0}
    if text == "退出工单分页":
        return {key: value for key,value in prior.items() if key != "ticketPage"}
    if text == "公交一线暂时恢复":
        return {**prior, "bus": "暂可用，待观察"}
    if text == "模拟图表格式错误":
        return {**prior, "bad_chart": True}
    if text == "演练提交异常字段":
        return {**prior, "bad_row": True}
    if text == "清除演练异常字段":
        return {**prior, "bad_row": False}
    if text == "显示未完成交接":
        return {**prior, "held": True}
    return None


def apply(action, payload, prior, snapshot):
    if action == "filter_district" and payload.get("district") in {"", "D01"}:
        return {**prior, "district": payload["district"]}
    if action == "adopt_internal":
        if not prior["plan"] or payload != {"plan": str(prior["plan"]), "scope": "internal_transport"}:
            raise UserError("此批准只适用于当前内部交通草案。")
        return None if prior["decision"] else {**prior, "decision": True}
    if action == "retry_water" and payload == {} and prior["water"] == "待重试":
        return {**prior, "water": "正常"}
    if action == "filter_water_ticket" and payload == {} and "ticketPage" in prior:
        return {**prior, "ticketPage": 0, "ticketKind": "水务"}
    if action == "next_ticket" and payload == {} and "ticketPage" in prior:
        return {**prior, "ticketPage": prior["ticketPage"]+1}
    if action == "retry_chart" and payload == {} and prior["bad_chart"]:
        return {**prior, "bad_chart": False}
    raise UserError("未登记该演练动作，不能执行。")


def project(sources, state, read):
    packet = next((item for item in sources if item["resource"]["name"] == "city-drill.json"), None)
    if packet is None:
        raise UserError("缺少演练底账。")
    city = json.loads(read(packet["resource"]))
    issued = next((item for item in sources if item["sha256"] == city["issued"]), None)
    if issued is None:
        raise UserError("缺少已签认的演练记录。")
    districts = city["districts"]
    if state["confirmed"] and state["confirmed"] != city["event"]["id"]:
        raise UserError("事件编号不属于本演练城市。")
    zones = city["event"]["zones"] if state["confirmed"] else {}
    capacity = sum({row["id"]: row["seats"] for row in city["shelters"]}.values())
    occupied = 300
    gap = max(0, state["need"] - (capacity - occupied))
    rows = [{"key": item["id"], "regionKey": item["id"], "values": {"district": item["name"], "population": item["residents"],
            "impact": zones.get(item["id"], 0), "reported": item["reported"] if item["reported"] is not None else "未报"},
            "evidence": [_evidence(issued, f"{item['name']} · 签认记录", page=2),
                         _evidence(packet, f"底账 {item['id']}")]} for item in districts
            if not state["district"] or item["id"] == state["district"]]
    stock = next((item for item in sources if item["resource"]["name"] == "演练库存单.pdf"), None)
    if stock and rows:
        rows[0]["evidence"].append(_evidence(stock, "库存原始记录 · 第 1 页", page=1))
    summary = f"{city['city']} · {len(districts)} 个区 · 常住人口 {sum(i['residents'] for i in districts):,}。"
    summary += f"演练交接 {city['shift']}。日间活动人群 {city['dayActivity']:,}（单独口径）。"
    summary += f"已确认影响 {sum(zones.values())} 个服务片区；预计安置缺口 {gap}。"
    if state["forecast"] and not state["confirmed"]:
        summary += "预报不计入实况。"
    status = "内部交通已批准" if state["decision"] else "待审批"
    services = {"交通": state["bus"], "供水": state["water"], "医疗汇总": "可用", "环卫": "可用"}
    text = lambda value: {"type": "text", "text": value}
    population_chart = {"type":"chart","kind":"bar","title":"当前区级常住人口","x":{"label":"行政区"},
                        "y":{"label":"常住人口","unit":"人"},"categories":[row["values"]["district"] for row in rows],
                        "series":[{"label":"常住人口","values":[row["values"]["population"] for row in rows]}],"select":"point"}
    reports = {"type":"chart","kind":"bar","title":"新增报告数量","x":{"label":"行政区"},
               "y":{"label":"新增报告"},"categories":[row["values"]["district"] for row in rows],
               "series":[{"label":"报告","values":[row["values"]["reported"] if type(row["values"]["reported"]) is int else None
                                                       for row in rows]}]}
    visual = {"type": "panel", "title": "市级值班概况", "layout": {"type": "vstack", "children": [
        text(f"总容量 {capacity}；已登记 {occupied}；剩余 {capacity-occupied}；预计新增 {state['need']}；缺口 {gap}。"),
        population_chart,
        reports,
        {"type": "group", "title": "服务状态", "children": [text(f"{key}：{value}") for key, value in services.items()]},
        text(f"内部交通方案：{status}；公告、警报、采购、付款均未执行。"),
    ]}}
    if state["bad_chart"]:
        visual = {"type":"panel","title":"异常图","layout":{"type":"chart","kind":"unknown"}}
    controls = [{"id":"filter_district","label":"只看东区" if not state["district"] else "返回全市",
                 "payload":{"district":"D01" if not state["district"] else ""}}]
    if state["plan"] and not state["decision"]:
        controls.append({"id":"adopt_internal","label":"只批准本版内部交通方案",
                         "payload":{"plan":str(state["plan"]),"scope":"internal_transport"}})
    if state["water"] == "待重试":
        controls.append({"id":"retry_water","label":"重试供水摘要","payload":{}})
    if state["bad_chart"]:
        controls.append({"id":"retry_chart","label":"重试图表","payload":{}})
    notices = ([{"key":city["event"]["id"],"text":f"积水通报 {city['event']['id']}","note":f"{len(state['sources'])} 个来源 · " +
                 ("已确认" if state["confirmed"] else "待核实")}] if state["sources"] else [])
    watch = {"title":"交接草稿（未发送）","items":[
        {"key":"pending","text":"未办：核对安置预测需求。"},
        {"key":"confirm","text":"待核实：核对未确认的观测资料。"},
        {"key":"decision","text":"已批准未执行：内部交通方案。"}] if state["decision"] else
        [{"key":"pending","text":"未办：核对安置预测需求。"},{"key":"confirm","text":"待核实：核对未确认的观测资料。"}]}
    if state.get("ticketPage") is not None:
        ticket = next((s for s in sources if s["resource"]["name"] == "sample-tickets.csv"), None)
        if ticket is None:
            raise UserError("缺少工单验收样本。")
        # Parse the real synthetic import; send only the requested page to UI.
        records = csv.DictReader(io.StringIO(read(ticket["resource"]).decode("utf-8")))
        page_size = 50
        start = state["ticketPage"] * page_size
        size = 0
        matched = 0
        rows = []
        kind = state.get("ticketKind")
        for index, row in enumerate(records):
            size += 1
            if kind and row["category"] != kind:
                continue
            if start <= matched < start + page_size:
                rows.append({"key": row["id"], "values": row, "evidence": [_evidence(ticket, f"工单 · 第 {index+2} 行")]})
            matched += 1
        controls = [{"id":"next_ticket","label":"下一页工单","payload":{}}] if start + page_size < matched else []
        if not kind:
            controls.append({"id":"filter_water_ticket","label":"只看水务工单","payload":{}})
        return {"summary": f"全部 {size:,} 条工单。第 {state['ticketPage']+1} 页，本页 {len(rows)} 条。"
                           + (f"筛选命中 {matched:,} 条。" if kind else ""),
                "rows": rows, "columns": [{"key": key, "label": label}
                                            for key, label in [("id","工单编号"),("district","区"),("category","类别")]],
                "controls":controls, "state":{"count":size,"matched":matched,"page":state["ticketPage"]+1,"pageSize":page_size}}
    if state["bad_row"]:
        rows[0]["values"]["population"] = None
    return {"summary":summary,"rows":rows,"visual":visual,"controls":controls,"notices":notices,
            "visualEvidence":[{"path":"1","index":i,"rowKey":r["key"]} for i,r in enumerate(rows)],
            **({"drafts":watch} if state["draft"] or state["held"] else
               {"drafts":{"title":"上一班待办","items":[{"key":"handover-1",
                 "text":f"{city['lastShift'][0]['title']} · {city['lastShift'][0]['owner']} · {city['lastShift'][0]['due']} · {city['lastShift'][0]['status']}"}]}}),
            "state":{"districts":len(districts),"population":sum(item["residents"] for item in districts),
                     "zones":zones,"capacity":capacity,"occupied":occupied,"forecastDemand":state["need"],
                     "gap":gap,"approvedInternal":state["decision"],"approvedVersion":state["plan"] if state["decision"] else None,
                     "published":False,"purchased":False,"paid":False,"services":services}}
