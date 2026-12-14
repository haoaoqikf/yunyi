"""从持久化事件还原每次工具调用的进度。"""

import ast
import json
from collections import defaultdict, deque
from itertools import groupby


def _result_summary(title, detail):
    """Only project known facts, never tool arguments, output text, paths or URLs."""
    if not detail:
        return None
    if title == "deliver_visual":
        if detail.startswith("已校验并交付："):
            return "图形已通过检查。"
        if detail.startswith("网页已登记："):
            return "补图已保存，可在回答中打开。"
        return None
    if title == "create_web_artifact":
        return "网页已保存，可在回答中打开。" if detail.startswith("已生成网页。") else "未确认网页已保存。"
    if title in {"download_file", "export_resource"}:
        return "文件已保存，可在回答中打开。" if detail.startswith("已保存") else "未确认文件已保存。"
    if title == "list_items" and detail == "当前没有关注事项。":
        return "没有已登记的关注事项。"
    if title not in {"configure_background_task", "list_background_tasks", "search_history", "read_history", "list_items"}:
        return None
    try:
        try:
            data = json.loads(detail)
        except ValueError:
            # Existing recorded dict tool results use str(dict), always capped on write.
            data = ast.literal_eval(detail)
    except (SyntaxError, ValueError, TypeError, RecursionError):
        return None
    if title == "list_items" and isinstance(data, list):
        return f"返回 {len(data)} 项关注事项。"
    if not isinstance(data, dict):
        return None
    if title == "configure_background_task" and data.get("registered") is True:
        sample = data.get("first_sample")
        if not isinstance(sample, dict):
            return "任务已登记，按计划运行。"
        state = sample.get("state")
        return {
            "完成": "任务已登记，首次采样成功。",
            "失败": "任务已登记，首次采样失败。",
            "超时": "任务已登记，首次采样超时。",
            "未执行": "任务已登记，首次采样未执行。",
            "已停止": "任务已登记，首次采样已停止。",
            "中断": "任务已登记，首次采样中断。",
        }.get(state, "任务已登记，首次采样尚未确认。")
    if title == "list_background_tasks":
        items = data.get("items")
        if isinstance(items, list):
            return f"返回 {len(items)} 项已登记的后台任务。" if items else "没有已登记的后台任务。"
        if isinstance(data.get("runs"), list):
            return f"返回 {len(data['runs'])} 条最近运行记录。"
    items = data.get("历史资料")
    if title in {"search_history", "read_history"} and isinstance(items, list):
        return f"返回 {len(items)} 条历史记录。"
    return None


def _steps(rows, state, summaries):
    steps = []
    pending = defaultdict(deque)
    for row in rows:
        key = (row["call_id"], None if row["call_id"] else row["title"])
        if row["kind"] == "result" and pending[key]:
            step = pending[key].popleft()
            step["state"] = row["state"]
            if summaries and row["state"] == "完成" and (summary := _result_summary(row["title"], row["detail"])):
                step["summary"] = summary
        elif row["kind"] == "tool" and row["call_id"] and pending[key]:
            # 授权后恢复时，同一调用可能再次发出开始事件。
            pending[key][0]["state"] = row["state"]
        else:
            step = {name: row[name] for name in ("seq", "title", "state")}
            steps.append(step)
            if summaries and row["kind"] == "result" and row["state"] == "完成":
                if summary := _result_summary(row["title"], row["detail"]):
                    step["summary"] = summary
            if row["kind"] == "tool":
                pending[key].append(step)
    if state != "执行中":
        for queue in pending.values():
            for step in queue:
                step["state"] = (
                    state if state in ("等待授权", "已取消") or
                    (state == "失败" and step["title"] == "configure_background_task") else "待核实"
                )
    return steps


def steps_for_runs(db, runs, *, summaries=True):
    """Project any number of run histories in two reads, with isolated pairing per run."""
    ids = sorted(set(runs))
    if not ids:
        return {}
    slots = ",".join("?" for _ in ids)
    states = {row["id"]: row["state"] for row in db.execute(
        f"SELECT id,state FROM agent_run WHERE id IN ({slots})", ids,
    )}
    result = {run: [] for run in states}
    fields = "seq,kind,title,state,call_id" + (",detail" if summaries else "")
    rows = db.execute(f"SELECT run,{fields} FROM agent_step WHERE run IN ({slots}) ORDER BY run,seq", ids)
    for run, history in groupby(rows, key=lambda row: row["run"]):
        if run in states:
            result[run] = _steps(history, states[run], summaries)
    return result


def steps_for_run(db, run, *, summaries=True):
    return steps_for_runs(db, (run,), summaries=summaries).get(run, [])
