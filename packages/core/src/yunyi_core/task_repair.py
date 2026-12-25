"""A bounded no-tool repair decision, isolated from model-generated commands."""
import json
from .task_contract import ADAPTERS, REPAIRABLE, verify_adapter

# No private task name, script, stdout, facts, paths, model instructions from the
# task, or credentials leave the machine. Only fixed diagnostic categories.
def repair_prompt(code, eligible):
    if code not in REPAIRABLE:
        raise ValueError("unknown diagnostic")
    adapter = ADAPTERS.get(code,"review") if eligible else "review"
    return (
        "You are a task-result repair classifier. The existing PowerShell task has already run; "
        "never run it again or modify execution permissions. Output exactly one JSON object, no markdown. "
        f"Diagnostic code: {code}. Allowed correction: {adapter}. "
        "event_report indicates a periodic report mistakenly emitted kind=event,type=report. "
        "A verified report_event_v1 adapter preserves script behavior and delivery settings, validates text/source/facts, "
        "and supplies a unique scheduled-slot key. report_kind_v1 wraps a validated report object; "
        "event_version_v1 adds the required missing protocol version to an otherwise valid observation. "
        "Select the allowed correction exactly if provided, otherwise review. "
        f'Response schema: {{"action":"{adapter}"}} or {{"action":"review"}}. No other keys or code.'
    )


def decide(reply, eligible, delivery, code="event_report"):
    try:
        if not isinstance(reply, str) or len(reply) > 512:
            return "review"
        value = json.loads(reply)
    except (ValueError, TypeError):
        return "review"
    if not isinstance(value, dict) or set(value) != {"action"}:
        return "review"
    candidate=ADAPTERS.get(code)
    return candidate if eligible and candidate and value["action"] == candidate and verify_adapter(candidate, delivery) else "review"


def review_diagnostic(code):
    return {
        "event_report": "报告与观察语义不匹配或正文不完整，需要核查目标与脚本输出。",
        "unknown_kind": "脚本结果类型不在协议内，需要检查脚本输出。",
        "event_type":"观察事件状态不受支持，需要核查报警与恢复逻辑。",
        "event_fields":"观察字段不完整或无效，需要核对事件字段。",
        "missing_delivery":"报告正文、来源或去重字段缺失，需要核查结果。",
        "json":"脚本输出不是单个 JSON 对象，需要检查 stdout 和序列化。",
        "utf8":"脚本编码无效，需要检查 PowerShell 输出编码。",
        "result_type":"JSON 顶层不是对象，需要检查业务输出。",
        "contract":"输出与所声明任务类型不匹配，需要核查任务契约。",
        "script_exit":"脚本异常退出，无法证明已执行操作没有副作用。",
        "reported_failure":"脚本报告采集失败，需要核查数据源和采集逻辑。",
    }.get(code,"需要核查这条任务。") + " 未修改或重放脚本。"
