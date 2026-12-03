"""从持久化事件还原每次工具调用的进度。"""

from collections import defaultdict, deque


def steps_for_run(db, run):
    record = db.execute("SELECT state FROM agent_run WHERE id=?", (run,)).fetchone()
    if record is None:
        return []
    steps = []
    pending = defaultdict(deque)
    for row in db.execute(
        "SELECT seq,kind,title,state,call_id FROM agent_step WHERE run=? ORDER BY seq", (run,)
    ):
        key = (row["call_id"], None if row["call_id"] else row["title"])
        if row["kind"] == "result" and pending[key]:
            pending[key].popleft()["state"] = row["state"]
        elif row["kind"] == "tool" and row["call_id"] and pending[key]:
            # 授权后恢复时，同一调用可能再次发出开始事件。
            pending[key][0]["state"] = row["state"]
        else:
            step = {name: row[name] for name in ("seq", "title", "state")}
            steps.append(step)
            if row["kind"] == "tool":
                pending[key].append(step)
    state = record["state"]
    if state != "执行中":
        for queue in pending.values():
            for step in queue:
                step["state"] = state if state in ("等待授权", "已取消") else "待核实"
    return steps
