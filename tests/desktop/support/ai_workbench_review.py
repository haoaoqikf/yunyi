"""Deterministic projection for acceptance only, not production research or advice."""
import json
import re
from yunyi_core.errors import UserError
from yunyi_core.supply_analysis import _evidence

TITLE = "AI 产业演练研究台"
SUPPORTED = {".json", ".pdf"}
COLS = (("label", "项目"), ("year", "年份"), ("status", "状态"), ("capacity", "可交付量"))
ACTION_LABELS = {"plus_power": "增加供电", "delay_project": "推迟项目", "add_package_limit": "施加封装上限",
                 "select_project": "选中项目"}

def matches(text):
    return bool(re.search(r"AI 产业演练", text))

def initial_selection(_text):
    cutoff = "2026-06-30" if "2026-06-30" in _text else "2026-12-05"
    return {"cutoff": cutoff, "filter": False, "plus": 0, "package": None,
            "delay": False, "selected": None, "draft": False, "hold": False, "badvisual": False, "report": False}

def followup(text, prior, _snapshot):
    if text.startswith("整理研究三问："):
        entries = [value.strip() for value in text.split("：", 1)[1].split("｜")]
        if len(entries) != 3 or len(set(entries)) != 3 or not all(4 <= len(value) <= 100 for value in entries):
            raise UserError("研究三问需要三个不同问题。")
        return {**prior, "planning": "目录", "questions": entries}
    if text.startswith("记录待验证判断："):
        entries = [value.strip() for value in text.split("：", 1)[1].split("｜")]
        if len(entries) != 3 or not all(4 <= len(value) <= 100 for value in entries[:2]) or entries[2] not in ("低", "中", "高"):
            raise UserError("每条判断需提供反证条件和高、中、低信心。")
        hypotheses = dict(prior.get("hypotheses", {}))
        hypotheses[entries[0]] = {"counter": entries[1], "confidence": entries[2]}
        if len(hypotheses) > 4:
            raise UserError("此演练最多保留四条判断。")
        return {**prior, "planning": "目录", "hypotheses": hypotheses}
    if text == "生成研究目录":
        return {**prior, "planning": "目录"}
    if text.startswith("切换研究尺度："):
        level = text.split("：",1)[1]
        if level not in ("整链", "环节", "公司"):
            raise UserError("请选择整链、环节或公司。")
        return {**prior, "planning": level}
    if text == "以 2026-06-30 为研究截止日":
        return {**prior, "cutoff": "2026-06-30"}
    changes = {
        "只看 2028 年以前已确认的项目": {"filter": True},
        "恢复基准方案": {"plus": 0, "package": None, "delay": False, "filter": False},
        "准备复核草稿": {"draft": True},
        "生成一页研究报告：NorthPulse 和 capacity plan": {"report": True},
        "开始慢速情景演练": {"hold": True},
        "结束慢速情景演练": {"hold": False},
        "演练图表无效": {"badvisual": True},
        "恢复图表": {"badvisual": False},
    }
    return {**prior, **changes[text]} if text in changes else None

def apply(action, payload, previous, snapshot):
    if action == "select_project" and payload.keys() == {"key"}:
        key = payload["key"]
        if not any(r["key"] == key for r in snapshot["rows"]):
            raise UserError("只能选择当前版本的项目。")
        return None if previous["selected"] == key else {**previous, "selected": key}
    expected = {
        "plus_power": {"amount": "20"},
        "delay_project": {"id": "alpha"},
        "add_package_limit": {"amount": "85"},
    }
    if action not in expected or expected[action] != payload:
        raise UserError("演练参数不在允许范围内。")
    update = {"plus_power": {"plus": 20}, "delay_project": {"delay": True},
              "add_package_limit": {"package": 85}}[action]
    return None if all(previous[k] == v for k, v in update.items()) else {**previous, **update}

def project(sources, setting, read):
    source = next((s for s in sources if s["resource"]["name"] == "sandbox-projects.json"), None)
    if not source:
        raise UserError("缺少演练资料。")
    data = json.loads(read(source["resource"]))
    report = next((s for s in sources if s["sha256"] == data["sha"]), None)
    if not report:
        raise UserError("缺少已登记的证据。")
    eligible = [p for p in data["batches"] if p["publication"] <= setting["cutoff"]]
    if setting["filter"]:
        eligible = [p for p in eligible if p["year"] < 2028 and p["status"] == "已确认"]
    first = eligible[0]
    power = data["power"] + setting["plus"]
    caps = [first["nominal"], power, setting["package"] or first["nominal"]]
    deliverable = min(caps)
    gap = first["nominal"] - deliverable
    rows = []
    for p in eligible:
        cap = deliverable if p["id"] == "alpha" else None
        period = f'{p["year"]}-12' if p["id"]=="alpha" and setting["delay"] else f'{p["year"]}-06'
        rows.append({"key": p["id"], "values": {"label": p["label"], "year": period, "status": p["status"],
                     "capacity": cap if cap is not None else "未披露", "placement": f"{p['status']} · {period}"},
                     "regionKey": p["region"],
                     "evidence": [_evidence(report, "容量样本 · 第 2 页", excerpt="虚构演练数据", page=2),
                                  _evidence(source, f"项目原记录 · {p['id']}")]})
    plan = {"plan": report["resource"], "planVersion": setting["cutoff"], "planSha": report["sha256"],
            "title": "项目区域分布（示意）", "labelField": "label", "statusField": "placement", "selectAction": "select_project",
            "selectedKey": setting["selected"],
            "regions": [dict(id="north", label="北区", x=5, y=10, width=42, height=80),
                        dict(id="south", label="南区", x=53, y=10, width=42, height=80)]}
    chart = {"type": "chart", "kind": "bar", "title": "约束与可交付量", "x": {"label": "环节"},
             "y": {"label": "样本算力单位"}, "categories": ["名义", "供电", "封装", "可交付"],
             "series": [{"label": "容量", "values": [*caps, deliverable]}], "select": "point"}
    link = {"type": "diagram", "kind": "architecture", "direction": "down", "title": "约束关系",
            "nodes": [{"id": "input", "label": f"名义 · {caps[0]}"}, {"id": "power", "label": f"供电 · {power}"},
                      {"id": "package", "label": f"封装 · {caps[2]}"}, {"id": "output", "label": f"可交付 · {deliverable}", "detail": rows[0]["values"]["year"]}],
            "edges": [{"from": link, "to": "output"} for link in ("input", "power", "package")]}
    timeline = {"type": "timeline", "items": [{"label": r["values"]["label"], "time": r["values"]["year"],
                                              "detail": f'可交付：{r["values"]["capacity"]}'} for r in rows]}
    relationships = {"type": "diagram", "kind": "architecture", "direction": "right", "title": "业务关系类型",
                     "nodes": [{"id": "cloud", "label": "样本云厂商"}, {"id": "model", "label": "样本模型公司"}],
                     "edges": [{"from": "cloud", "to": "model", "label": label} for label in ("供货", "投资", "合作")]}
    visual = {"type": "panel", "title": "情景视图", "layout": {"type": "vstack", "children": [link, chart, timeline, relationships]}}
    if setting["report"]:
        visual = {"type": "panel", "title": "一页研究报告", "layout": {"type": "vstack", "children": [
            {"type": "text", "tone": "strong", "text": f"结论：同口径最多交付 {deliverable}，仍缺 {gap}。"},
            chart,
            {"type": "text", "text": "原因：交付量由最紧的约束决定，不能把不同环节的缺口直接相加。"},
            link,
        ]}}
    planning = setting.get("planning")
    if planning == "目录":
        def group(title, texts):
            return {"type": "group", "title": title,
                    "children": [{"type": "text", "text": line} for line in texts]}
        questions = setting.get("questions", ["尚未录入研究问题"])
        hypotheses = setting.get("hypotheses", {})
        known = f"已知：样本名义容量 {first['nominal']}，当前版本可交付 {deliverable}。"
        disputed = [f"{claim}；反证：{data['counter']}；信心：{data['confidence']}。" for claim, data in hypotheses.items()]
        visual = {"type": "panel", "title": "研究目录", "layout": {"type": "vstack", "children": [
            group("研究三问", questions), group("已知", [known]), group("争议", disputed or ["尚未登记待验证判断"]),
            group("未知", ["未披露项目的实际投运时间，保持未知。"]),
        ]}}
    elif planning in ("整链", "环节", "公司"):
        nodes = {
            "整链": [("units", "算力供给"), ("power", "供电与设施"), ("apps", "模型与应用")],
            "环节": [("north", "北区供电"), ("sink", "可交付容量")],
            "公司": [("operator", "NorthPulse 样本公司")],
        }[planning]
        diagram = {"type": "diagram", "kind": "architecture", "title": f"研究尺度：{planning}",
                   "nodes": [{"id": key, "label": label} for key, label in nodes],
                   "edges": [{"from": left[0], "to": right[0]} for left, right in zip(nodes, nodes[1:])]}
        visual = {"type": "panel", "title": "研究尺度", "layout": diagram}
    if setting["badvisual"]:
        visual = {"type": "panel", "title": "损坏视图", "layout": {"type": "chart", "kind": "unknown"}}
    controls = [
        {"id": "plus_power", "label": "供电增加 20", "payload": {"amount": "20"}},
        {"id": "add_package_limit", "label": "封装限制 85", "payload": {"amount": "85"}},
        {"id": "delay_project", "label": "北区一期延后半年", "payload": {"id": "alpha"}},
    ]
    return {"rows": rows, "summary": f"同口径虚构样本：名义 {first['nominal']}，可交付 {deliverable}，缺口 {gap}。", "visual": visual,
            **({} if setting["report"] or planning else {"spatial": plan}), "controls": controls,
            "visualEvidence": [{"path": "1", "index": index, "rowKey": "alpha"} for index in range(4)],
            **({"drafts": {"title": "待核对草稿（未发送）", "items": [{"key": "proof", "text": "请核对北区披露日期。"}]}} if setting["draft"] else {}),
            "state": {"deliverable": deliverable, "gap": gap, "power": power, "projects": [p["id"] for p in eligible]}}
