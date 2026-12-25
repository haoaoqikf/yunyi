"""The task result boundary. Never forward raw invalid stdout or exception text."""
import json
from . import observation
from .background_protocol import release_rows

CONTRACTS = {"legacy", "report", "observation", "reminder", "custom"}
REPAIRABLE = {"event_report", "unknown_kind", "event_type", "event_fields", "missing_delivery", "json", "utf8", "result_type", "contract", "script_exit", "reported_failure"}
REPORT_ADAPTER = "report_event_v1"
REPORT_KIND_ADAPTER = "report_kind_v1"
EVENT_VERSION_ADAPTER = "event_version_v1"
ADAPTERS = {"event_report": REPORT_ADAPTER, "unknown_kind": REPORT_KIND_ADAPTER, "event_fields": EVENT_VERSION_ADAPTER}
STAGES = {"schedule", "launch", "execute", "decode", "parse", "validate", "deliver", "complete"}


class ContractError(ValueError):
    def __init__(self, code, detail, stage="validate"):
        super().__init__(detail)
        self.code, self.detail, self.stage = code, detail, stage


def invalid(code, detail, stage="validate"):
    raise ContractError(code, detail, stage)


def text_field(value, limit):
    return isinstance(value, str) and bool(value.strip()) and len(value) <= limit


def validate_result(result):
    if not isinstance(result, dict):
        invalid("result_type", "结果协议：JSON 顶层必须为对象。")
    kind = result.get("kind")
    if kind == "project-releases":
        try:
            return release_rows(result)
        except (ValueError, TypeError, KeyError):
            invalid("release_fields", "结果协议：项目发布字段无效。")
    if kind == "event":
        if result.get("type") == "report":
            invalid("event_report", "结果协议：观察事件 type 只允许 alert/recovered，当前为 report。周期报告应使用报告契约。")
        if result.get("type") not in ("alert", "recovered"):
            invalid("event_type", "结果协议：观察事件 type 只允许 alert/recovered。")
        # Name fixed fields, without exposing attacker-controlled values.
        try:
            return observation.validate_event(result)
        except (ValueError, TypeError, KeyError, OverflowError):
            if result.get("version") != 1 or type(result.get("version")) is not int:
                invalid("event_fields", "结果协议：观察事件 version 必须为整数 1。")
            if set(result) != observation.EVENT_FIELDS:
                invalid("event_fields", "结果协议：观察事件需要 kind/version/id/source/subject/type/time/facts，不能缺少或增加字段。")
            invalid("event_fields", "结果协议：观察事件标识、时间或 facts 格式不合法。")
    if kind not in ("silent", "conversation", "notification", "failed"):
        invalid("unknown_kind", "结果协议：kind 不受支持；可用 silent/conversation/notification/failed/event/project-releases，报告契约另支持 report。")
    if kind in ("conversation", "notification"):
        for field, limit in (("text", 16000), ("key", 240), ("source", 2048)):
            if not text_field(result.get(field), limit):
                invalid("missing_delivery", f"投递协议：{field} 必须是非空字符串，且不超过 {limit} 字符。")
    if kind in ("conversation","notification"):
        return {field:result[field] for field in ("kind","text","key","source")}
    if kind=="silent":
        return {"kind":"silent"}
    return result


def _report(result, delivery, scheduled):
    if not text_field(result.get("text"), 16000):
        invalid("missing_delivery", "报告协议：text 必须是非空字符串，且不超过 16000 字符。")
    if not text_field(result.get("source"), 2048):
        invalid("missing_delivery", "报告协议：source 必须是非空字符串，且不超过 2048 字符。")
    if delivery == "silent":
        return {"kind": "silent"}
    # The scheduled slot belongs to Server, not model/Worker. Never reuse a
    # fixed daily key or allow an arbitrary script to redirect delivery.
    return {"kind": delivery, "source": result["source"], "text": result["text"], "key": "report:" + scheduled}


def adapt_report_event(result, delivery, scheduled):
    """A bounded, side-effect-free adapter, not a model-authored program."""
    if not isinstance(result, dict) or result.get("kind") != "event" or result.get("type") != "report":
        return result
    if type(result.get("version")) is not int or result["version"] != 1:
        invalid("event_fields", "报告转换：需要 version=1。")
    # Only known report shape; never interpret output as executable code.
    content = result.get("text") or result.get("summary")
    facts = result.get("facts")
    if not content and isinstance(facts, dict) and 1 <= len(facts) <= 32:
        if not all(text_field(k, 64) and observation._fact(v) for k, v in facts.items()):
            invalid("event_fields", "报告转换：facts 必须由可读的标量字段构成。")
        content = "\n".join(f"{observation._plain(k)}：{observation._plain(v)}" for k, v in facts.items())
    elif not text_field(content, 16000):
        invalid("missing_delivery", "报告转换：缺少可读报告正文或标量 facts。")
    return _report({"text": content, "source": result.get("source")}, delivery, scheduled)


def add_event_version(result):
    if isinstance(result,dict) and result.get("kind")=="event" and set(result)==observation.EVENT_FIELDS-{"version"}:
        return {**result,"version":1}
    return result


def normalize_result(result, contract, delivery, scheduled, adapter=None):
    if not isinstance(contract,str) or contract not in CONTRACTS:
        invalid("contract", "任务结果契约未知。")
    if adapter == REPORT_ADAPTER:
        result = adapt_report_event(result, delivery, scheduled)
    elif adapter == REPORT_KIND_ADAPTER and isinstance(result,dict) and result.get("kind")=="report":
        result = _report(result, delivery, scheduled)
    elif adapter == EVENT_VERSION_ADAPTER:
        result = add_event_version(result)
    if isinstance(result, dict):
        kind = result.get("kind")
        if contract == "report":
            if kind == "report":
                return _report(result, delivery, scheduled)
            if kind in ("conversation", "notification"):
                # Existing delivery-shaped reports remain accepted; transport
                # owns the slot key and selected delivery.
                return _report(result, delivery, scheduled)
            if kind not in ("silent", "failed"):
                invalid("event_report" if kind == "event" and result.get("type") == "report" else "contract",
                        "报告任务必须输出 report 或 silent/failed。")
        if contract == "observation" and kind not in ("event", "silent", "failed"):
            invalid("contract", "观察任务必须输出 event 或 silent/failed。")
        if contract == "reminder" and kind not in ("conversation", "notification", "failed"):
            invalid("contract", "提醒任务必须输出 conversation/notification 或 failed。")
        if contract == "custom" and kind == "report":
            return _report(result, delivery, scheduled)
    return result


def preflight(contract, sample, delivery):
    if not isinstance(contract,str) or contract not in CONTRACTS:
        invalid("contract", "未知任务结果契约。")
    if contract != "legacy" and sample is None:
        invalid("contract", "请提供符合结果契约的成功样例 sample_result。")
    if sample is not None:
        try:
            if len(json.dumps(sample, ensure_ascii=False, allow_nan=False)) > 65536:
                invalid("contract", "结果样例太大。")
        except (ValueError, TypeError, RecursionError):
            invalid("contract", "结果样例不是有效 JSON。")
        normalized = validate_result(normalize_result(sample, contract, delivery, "2000-01-01T00:00:00+00:00"))
        if normalized["kind"] == "failed" or (normalized["kind"] == "silent" and contract in ("report","reminder") and delivery != "silent"):
            invalid("contract", "请提供成功投递样例，而不是失败或静默样例。")


def adapter_eligible(result, contract, delivery, code="event_report"):
    """Check exact failed output in memory. Never send or persist its values."""
    if not isinstance(result, dict):
        return False
    try:
        if code=="event_fields" and contract in ("legacy","observation","custom") and result.get("kind")=="event" and "version" not in result:
            candidate=add_event_version(result)
            return candidate is not result and validate_result(candidate)["kind"]=="event"
        if code=="unknown_kind" and result.get("kind")=="report" and delivery!="silent" and contract in ("legacy","custom"):
            return validate_result(_report(result,delivery,"slot"))["kind"]==delivery
        if code!="event_report" or contract not in ("legacy", "report", "custom") or delivery=="silent":
            return False
        if result.get("kind")!="event" or result.get("type")!="report":
            return False
        candidate = adapt_report_event(result, delivery, "2000-01-01T00:00:00+00:00")
        return validate_result(candidate)["kind"] == delivery
    except ContractError:
        return False


def verify_adapter(adapter, delivery):
    if adapter == EVENT_VERSION_ADAPTER:
        sample={"kind":"event","id":"test","source":"fixture","subject":"metric","type":"alert",
                "time":"2000-01-01T00:00:00Z","facts":{"metric":1}}
        return validate_result(add_event_version(sample))=={**sample,"version":1,"time":"2000-01-01T00:00:00.000000+00:00"}
    if adapter not in (REPORT_ADAPTER,REPORT_KIND_ADAPTER) or delivery=="silent":
        return False
    sample = {"kind":"event","version":1,"type":"report","source":"test","facts":{"sample":1}}
    normalize = lambda slot: (adapt_report_event(sample,delivery,slot) if adapter==REPORT_ADAPTER else
                              _report({"kind":"report","text":"sample","source":"test"},delivery,slot))
    a,b = validate_result(normalize("slot-a")),validate_result(normalize("slot-b"))
    return a["kind"] == delivery and a["key"] != b["key"] and "sample" in a["text"]


def contains_secret(value, secret):
    if not secret:
        return False
    pending=[value]
    while pending:
        item=pending.pop()
        if isinstance(item,str) and secret in item:
            return True
        if isinstance(item,dict):
            pending.extend(item.keys());pending.extend(item.values())
        elif isinstance(item,list):
            pending.extend(item)
    return False
