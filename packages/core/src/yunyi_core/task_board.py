"""Projection of process state, not a second task or execution registry."""


_LIVE = {"waiting", "running", "confirmation"}
_STAGE = {
    "waiting_model": "等待模型响应",
    "thinking": "正在思考",
    "generating_web": "正在生成网页",
    "preview_ready": "预览已保存",
    "responding": "正在回答",
    "reading_web": "正在查网页",
    "summarizing_web": "正在整理答案",
}
_WORKBENCH = {"loading": "running", "complete": "completed", "partial": "failed",
              "failed": "failed", "stopped": "stopped", "interrupted": "interrupted"}
_BACKGROUND = {"运行中": "running", "完成": "completed", "失败": "failed", "超时": "failed",
               "已停止": "stopped", "中断": "interrupted"}


def chat_task_state(row, frames):
    if row["status"] == "发送中":
        return "running" if frames.get(row["question"]) not in (None, "waiting_model") else "waiting"
    if row["status"] == "已取消" or row["state"] == "已取消":
        return "stopped"
    if row["state"] == "已中断" or row["interrupted"]:
        return "interrupted"
    if row["status"] == "等待授权" or row["state"] == "等待授权":
        return "confirmation"
    if row["status"] == "失败" or row["state"] == "失败":
        return "failed"
    if row["status"] == "完成":
        return "completed"
    return "interrupted"


def overview(db, frames, workbenches):
    rows = db.execute("""
        WITH latest AS (SELECT question,MAX(id) AS run FROM agent_run GROUP BY question),
        projected AS (
        SELECT q.id AS question,q.body AS title,q.status,q.created,
               CASE WHEN json_valid(q.detail)
                    THEN json_extract(q.detail,'$.error')='上次请求已中断，可重试。' ELSE 0 END AS interrupted,
               a.id AS run,a.state,COALESCE(a.updated,q.created) AS updated,
               (SELECT COUNT(*) FROM agent_step s WHERE s.run=a.id AND s.kind='tool') AS calls,
               EXISTS(SELECT 1 FROM agent_step s WHERE s.run=a.id AND s.kind='tool'
                 AND s.title!='show_tasks'
                 AND (s.title!='present_workspace'
                      OR CASE WHEN json_valid(q.detail)
                              THEN json_extract(q.detail,'$.navigation') IS NOT 'view' ELSE 1 END)) AS has_work
        FROM message q LEFT JOIN latest l ON q.id=l.question LEFT JOIN agent_run a ON a.id=l.run
        WHERE q.role='用户' AND (a.id IS NOT NULL OR q.status IN ('发送中','失败') OR
             (CASE WHEN json_valid(q.detail)
                THEN json_extract(q.detail,'$.error')='上次请求已中断，可重试。' ELSE 0 END))
        )
        SELECT * FROM projected
        WHERE status IS NOT '完成' OR has_work OR interrupted IS 1
            OR state IN ('已取消','已中断','等待授权','失败')
        ORDER BY (status IN ('发送中','等待授权')) DESC, COALESCE(run,question) DESC LIMIT 40
    """).fetchall()
    items = []
    for row in rows:
        state = chat_task_state(row, frames)
        detail = _STAGE.get(frames.get(row["question"]), "") if state == "running" else ""
        if state in ("running", "waiting") and row["calls"]:
            detail = " · ".join(filter(None, (detail, f"{row['calls']} 次工具调用")))
        items.append({"id": f"reply-{row['question']}", "kind": "reply", "title": row["title"][:160],
                      "state": state, "detail": detail if state in ("running", "waiting") else "",
                      "updated": row["updated"], "question": row["question"]})
    for bench in workbenches:
        state = _WORKBENCH[bench["phase"]]
        detail = f"已取回 {len(bench['series'])} / {len(bench['countries'])} 个序列"
        if bench["phase"] == "partial":
            detail += "，部分数据未取得"
        items.append({"id": f"analysis-{bench['id']}", "kind": "analysis",
                      "title": (bench["objective"] or "数据分析")[:160], "state": state, "detail": detail,
                      "analysis": bench["id"], "revision": bench["version"]})
    for row in db.execute("""
        SELECT r.id,r.state,r.started,r.finished,t.id AS task,t.name
        FROM background_run r JOIN background_task t ON t.id=r.task
        ORDER BY (r.state='运行中') DESC,r.rowid DESC LIMIT 24
    """):
        state = _BACKGROUND.get(row["state"], "failed")
        items.append({"id": f"background-{row['id']}", "kind": "background", "title": row["name"][:160],
                      "state": state, "detail": ("后台脚本 · 超时" if row["state"] == "超时" else "后台脚本"),
                      "updated": row["finished"] or row["started"], "task": row["task"], "runKey": row["id"]})
    return {"taskBoard": {
        "active": [item for item in items if item["state"] in _LIVE],
        "recent": sorted((item for item in items if item["state"] not in _LIVE),
                         key=lambda item: item.get("updated", ""), reverse=True)[:30],
    }}
