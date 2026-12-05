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
            "delay": False, "selected": None, "draft": False, "hold": False, "badvisual": False}

def followup(text, prior, _snapshot):
    if text == "以 2026-06-30 为研究截止日":
        return {**prior, "cutoff": "2026-06-30"}
    changes = {
        "只看 2028 年以前已确认的项目": {"filter": True},
        "恢复基准方案": {"plus": 0, "package": None, "delay": False, "filter": False},
        "准备复核草稿": {"draft": True},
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
    if setting["badvisual"]:
        visual = {"type": "panel", "title": "损坏视图", "layout": {"type": "chart", "kind": "unknown"}}
    controls = [
        {"id": "plus_power", "label": "供电增加 20", "payload": {"amount": "20"}},
        {"id": "add_package_limit", "label": "封装限制 85", "payload": {"amount": "85"}},
        {"id": "delay_project", "label": "北区一期延后半年", "payload": {"id": "alpha"}},
    ]
    return {"rows": rows, "summary": f"同口径虚构样本：名义 {first['nominal']}，可交付 {deliverable}，缺口 {gap}。", "visual": visual,
            "spatial": plan, "controls": controls,
            "visualEvidence": [{"path": "1", "index": index, "rowKey": "alpha"} for index in range(4)],
            **({"drafts": {"title": "待核对草稿（未发送）", "items": [{"key": "proof", "text": "请核对北区披露日期。"}]}} if setting["draft"] else {}),
            "state": {"deliverable": deliverable, "gap": gap, "power": power, "projects": [p["id"] for p in eligible]}}
