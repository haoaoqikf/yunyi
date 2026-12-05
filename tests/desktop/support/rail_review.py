"""Synthetic railway acceptance adapter. Never registered by the desktop product."""
from copy import deepcopy
import json
import re

from yunyi_core.errors import UserError
from yunyi_core.supply_analysis import _evidence

TITLE = "云岭铁路工作台"
SUPPORTED = {".json", ".pdf"}
ACCEPTS_APPEND = True
COLS = (("package", "标段"), ("phase", "工序"), ("offset", "预测偏移"), ("state", "当前状态"))
ACTION_LABELS = {"approve_schedule": "批准进度安排", "retry_projection": "重试读取计划"}


def matches(text):
    return bool(re.search(r"铁路(?:工程)?演练", text))


def initial_selection(_text):
    return {"closure": [], "scenario": False, "accepted": False, "inspection": "待整改", "hold": False}


def append_matches(text):
    return text == "补充铁路演练资料"


def followup(text, previous, snapshot):
    text = text.strip().rstrip("。")
    result = deepcopy(previous)
    if text in {"录入停工事件 E-04 来源 业主", "录入停工事件 E-04 来源 施工日报"}:
        source = text.split()[-1]
        if source in result["closure"]:
            return previous
        result["closure"] = sorted([*result["closure"], source])
    elif text == "模拟分段移交":
        if not result["closure"]:
            raise UserError("没有停工事件，不能应用恢复场景。")
        result["scenario"] = True
    elif text == "上传整改佐证":
        if result["inspection"] == "已签认":
            raise UserError("已签认项目不得用照片覆盖。")
        result["inspection"] = "待复验"
    elif text == "录入正式复验签认":
        if result["inspection"] != "待复验":
            raise UserError("缺少等待复验的记录。")
        result["inspection"] = "已签认"
    elif text == "开始受控慢计算":
        result["hold"] = True
    elif text == "结束受控慢计算":
        result["hold"] = False
    else:
        return None
    return result


def apply(action, payload, previous, snapshot):
    if action == "retry_projection" and payload == {}:
        return {**previous, "hold": False}
    if action != "approve_schedule" or payload != {"plan": "staged_handover"}:
        raise UserError("此工作台只可确认指定的演练进度计划。")
    if not previous["scenario"] or snapshot["status"] != "complete":
        raise UserError("当前没有可确认的分段移交方案。")
    if previous["accepted"]:
        return None
    return {**previous, "accepted": True}


def project(sources, selection, read):
    data = None
    for source in sources:
        if source["resource"]["name"] == "rail-plan.json":
            data_source = source
            data = json.loads(read(source["resource"]))
            break
    if data is None:
        raise UserError("缺少铁路演练计划。")
    document = next((s for s in sources if s["sha256"] == data["approved_sha"]), None)
    if document is None:
        raise UserError("未找到批准版图纸原件。")
    if len(data["packages"]) != 8 or len(data["stations"]) != 14:
        raise UserError("演练资料与线路底账不符。")
    entered = bool(selection["closure"])
    delay = (data["impact"] - (data["recovery"] if selection["scenario"] else 0)) if entered else 0
    dependencies = set(data["dependent_packages"])
    affected, handoff = data["affected"], data["handoff"]
    activated = selection["inspection"] == "已签认"
    rows = []
    for i, (key, phase) in enumerate(data["packages"], 1):
        state = ("复验已签认" if activated else selection["inspection"]) if key == affected else "维持原安排"
        if key == handoff:
            state = "可进入下一演练阶段" if activated else "联调条件未满足"
        entries = [_evidence(data_source, f"计划 · 第 {i} 项")]
        if key == affected:
            entries.insert(0, _evidence(document, "批准图纸 · 第 2 页", page=2))
        rows.append({"key": key, "values": {"package": key, "phase": phase, "offset": f"{delay if key in dependencies else 0} 天",
                                         "state": state}, "evidence": entries})
    notices = ([{"key": "E-04", "text": f"{affected} 工点停工", "note": "、".join(selection["closure"])}] if entered else [])
    controls = ([{"id": "approve_schedule", "label": "只批准进度", "payload": {"plan": "staged_handover"}}]
                if selection["scenario"] and not selection["accepted"] else [])
    signed = "进度已批准" if selection["accepted"] else "进度未批准"
    drafts = {"title": "交接草稿（未下发）", "items": [
        {"key": affected, "text": f"{affected}：预计偏移 {delay} 天，验收为 {selection['inspection']}。"},
        {"key": handoff, "text": f"{handoff}：按区段交接，设备与联调门槛独立。"},
    ]}
    return {"rows": rows, "notices": notices, "controls": controls, "drafts": drafts,
            "summary": f"线路 {data['distance']} 公里 · {len(data['stations'])} 站 · {len(rows)} 标段。预计晚 {delay} 天。{signed}，费用待审，未付款。",
            "state": {"criticalOffset": delay, "scheduleApproved": selection["accepted"], "costApproved": False,
                      "commissioningReady": activated, "approvedSHA": document["sha256"]}}
