"""共享 RPC 调度分类。可调用的方法仍由各端明确授权。"""

# Read-only projections need no durable dedup record. All other invocations
# have at-most-once registration, including if the caller disconnects.
READS = frozenset({"status", "timeline", "history.search", "history.inspect", "history.question_body",
    "history.answer_body", "runs.overview", "runs.inspect", "resource.get", "settings",
    "background.get", "config.list", "config.history", "workbench.get", "structured.get",
    "structured.compare", "chat.submission_status", "acp.status", "resource.preview_table"})
CONTROL = frozenset({"chat.stop", "agent.cancel", "trust.emergency_stop", "background.stop_run", "task.cancel"})


def is_control(packet):
    method = packet["method"]
    return method in CONTROL or (
        method == "surface.act" and packet["params"].get("action") == "stop"
    )
