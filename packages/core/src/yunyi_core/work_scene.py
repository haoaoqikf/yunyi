"""One bounded projection of the existing messages, runs and immutable resources."""

import json

from .agent.progress import steps_for_runs
from .components import current_detail
from .errors import UserError
from .memory_context import history_filter
from .resources import Resources
from .task_board import chat_task_state

MAX_TURNS = 24
MAX_STEPS = 24


def resolve(db, question):
    if type(question) is not int or not 0 < question < 2**53:
        raise UserError("无法确定要查看的工作现场。")
    row = db.execute("SELECT * FROM message WHERE role='用户' AND id=?", (question,)).fetchone()
    if not row:
        raise UserError("没有找到这个工作现场。")
    try:
        detail = json.loads(row["detail"] or "{}")
    except ValueError:
        detail = {}
    parent = detail.get("work_scene") if isinstance(detail, dict) else None
    if type(parent) is int and 0 < parent < question:
        root = db.execute("SELECT * FROM message WHERE role='用户' AND id=?", (parent,)).fetchone()
        if root:
            return root
    return row


def _questions(db, root, limit=MAX_TURNS - 1, *, before=None):
    boundary = " AND id < ?" if before is not None else ""
    args = (root["id"], limit) if before is None else (root["id"], before, limit)
    related = db.execute(f"""SELECT * FROM message
        WHERE role='用户' AND json_valid(detail) AND json_extract(detail,'$.work_scene')=?
        {boundary} ORDER BY id DESC LIMIT ?""", args).fetchall()
    return [root, *reversed(related)]


def context(db, question, scene):
    root = resolve(db, scene)
    if root["id"] >= question:
        return None
    # Retry against the original turn: select eligible history before taking the latest six.
    recent = _questions(db, root, limit=6, before=question)
    ids = [row["id"] for row in recent]
    slots = ",".join("?" for _ in ids)
    # The scene remains readable in inspect(), but model context honors the
    # same memory retirements and source dependencies as ordinary history.
    where, args = history_filter(db, root["item"], question)
    answers = db.execute(f"""SELECT id,reply_to,body {where} AND role='云仪'
        AND reply_to IN ({slots}) ORDER BY id DESC LIMIT 3""", (*args, *ids)).fetchall()
    refs = Resources.message_refs(db, [row["id"] for row in answers])
    return {"目标": root["body"][:400],
            "已经得到的结论": [{"摘要": row["body"][:600],
                "可引用产物": [f"resource:{ref['id']}/{ref['version']}" for ref in refs[row["id"]][:4]]}
                for row in answers]}


def inspect(db, question, frames):
    root = resolve(db, question)
    questions = _questions(db, root)
    ids = [row["id"] for row in questions]
    slots = ",".join("?" for _ in ids)
    answers = db.execute(f"""SELECT * FROM message WHERE role='云仪' AND reply_to IN ({slots})
        AND id IN (SELECT MAX(id) FROM message WHERE role='云仪' AND reply_to IN ({slots}) GROUP BY reply_to)
        ORDER BY id""", [*ids, *ids]).fetchall()
    refs = Resources.message_refs(db, [*ids, *(row["id"] for row in answers)])
    messages = []
    for row in [*questions, *answers]:
        entry = dict(row)
        entry["detail"] = current_detail(json.loads(entry["detail"] or "{}"))
        entry["resources"] = refs.get(entry["id"], [])
        messages.append(entry)
    runs = db.execute(f"""SELECT q.id AS question,q.status,a.id AS run,a.state,
        CASE WHEN json_valid(q.detail)
             THEN json_extract(q.detail,'$.error')='上次请求已中断，可重试。' ELSE 0 END AS interrupted
        FROM message q LEFT JOIN agent_run a ON a.id=(
          SELECT MAX(r.id) FROM agent_run r WHERE r.question=q.id
        ) WHERE q.id IN ({slots})""", ids).fetchall()
    steps = steps_for_runs(db, [row["run"] for row in runs if row["run"] is not None])
    progress = [{"question": row["question"], "run": row["run"], "state": chat_task_state(row, frames),
                 "steps": steps.get(row["run"], [])[-MAX_STEPS:]}
                for row in runs]
    return {"root": root["id"], "title": root["body"][:180], "messages": messages, "progress": progress}
