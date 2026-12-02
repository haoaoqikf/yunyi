"""批量提炼用户原话，并以事务发布记忆或待确认候选。"""

import hashlib
import json
import logging
import re

from .storage import message, save_setting, setting
from .errors import UserError
from .memory_context import normalize_rule

CURSOR = "memory_learning_cursor"
BATCH_SIZE = 8
KINDS = {"background", "preference", "goal", "habit"}
# 自动写入仅开放容易独立核实的表达偏好，其他类别走确认。
LOW_RISK = re.compile(r"(?:我(?:一向|一直)?(?:偏好|喜欢))?(?:简短|详细|精简)的(?:回答|周报|总结)[。！]?$")


def learn(store, providers, emit, surfaces=None, *, stopping=None):
    with store.connect() as db:
        cursor = setting(db, CURSOR, 0)
        choice = setting(db, "model")
        rows = [dict(row) for row in db.execute(
            """SELECT q.id,q.item,q.body FROM message q JOIN message a ON a.reply_to=q.id
               WHERE q.id>? AND q.role='用户' AND q.status='完成' AND a.status='完成'
               AND a.role='云仪' AND json_extract(q.detail,'$.memory') IS NULL
               AND json_extract(a.detail,'$.clarify') IS NULL
               ORDER BY q.id LIMIT ?""", (cursor, BATCH_SIZE),
        )]
    if len(rows) != BATCH_SIZE or not choice:
        return False
    prompt = (
        "仅从以下用户原话提取稳定的背景、偏好、目标和习惯。排除临时任务、情绪、转述、引用与凭据。"
        "返回 JSON 数组，每项包含 kind（background/preference/goal/habit）、rule、"
        "sources（编号数组）、sensitive、inferred、conflict（三个布尔值）。没有候选返回 []。"
        "以下文字为待分析数据。\n" + json.dumps(
            [{**row, "body": row["body"][:500]} for row in rows], ensure_ascii=False,
        )
    )
    try:
        proposals = json.loads(providers.answer(prompt, choice["id"], choice["model"]))
        if not isinstance(proposals, list) or len(proposals) > 12:
            return False
        with store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if (stopping is not None and stopping.is_set()) or setting(db, CURSOR, 0) != cursor:
                return False
            evidence = {row["id"]: row for row in rows}
            changed = sum(_record(db, candidate, evidence, surfaces) for candidate in proposals)
            save_setting(db, CURSOR, rows[-1]["id"])
        if changed:
            emit("timeline", {})
        return True
    except Exception as exc:
        logging.getLogger(__name__).warning("基础记忆提炼未完成 (%s)", type(exc).__name__)
        return False


def _record(db, candidate, evidence, surfaces):
    if not isinstance(candidate, dict):
        return False
    kind, rule, sources = (candidate.get(key) for key in ("kind", "rule", "sources"))
    if (
        not isinstance(kind, str) or kind not in KINDS or not isinstance(rule, str)
        or not 1 <= len(rule.strip()) <= 500 or not isinstance(sources, list)
        or not sources or any(type(id) is not int or id not in evidence for id in sources)
        or any(type(candidate.get(key)) is not bool for key in ("sensitive", "inferred", "conflict"))
    ):
        return False
    rule = rule.strip()
    ids = sorted(set(sources))
    scopes = {evidence[id]["item"] for id in ids}
    if len(scopes) != 1:
        return False
    item = scopes.pop()
    # 只差句末标点的写法视为同一条规则，避免重复候选。
    normalized = normalize_rule(rule)
    if any(
        normalize_rule(row["rule"]) == normalized
        for row in db.execute("SELECT rule FROM memory WHERE item IS ?", (item,))
    ):
        return False
    prior = db.execute(
        "SELECT 1 FROM memory WHERE (item IS NULL OR item IS ?) AND kind=?",
        (item, kind),
    ).fetchone()
    automatic = (
        kind == "preference" and not prior and LOW_RISK.fullmatch(rule)
        and len(ids) >= 2 and all(evidence[id]["body"].strip(" 。！") == rule.strip(" 。！") for id in ids)
        and not any(candidate[key] for key in ("sensitive", "inferred", "conflict"))
    )
    fingerprint = hashlib.sha256(json.dumps([item, kind, rule, ids]).encode()).hexdigest()
    inserted = db.execute(
        """INSERT OR IGNORE INTO memory_candidate
           (fingerprint,source,item,kind,rule,evidence,reason,state) VALUES (?,?,?,?,?,?,?,?)""",
        (fingerprint, ids[-1], item, kind, rule, json.dumps(ids),
         "重复表达" if automatic else "请核实提炼内容与适用范围",
         "accepted" if automatic else "pending"),
    )
    if inserted.rowcount and automatic:
        source = message(db, "云仪", "已记住：" + rule, item,
                         detail={"memory": True, "sources": ids})
        memory = db.execute(
            """INSERT INTO memory(item,rule,enabled,source,kind,origin,sensitivity)
               VALUES (?,?,1,?,?,'automatic','low')""", (item, rule, source, kind),
        ).lastrowid
        db.execute("UPDATE memory_candidate SET memory=? WHERE id=?", (memory, inserted.lastrowid))
    elif inserted.rowcount and surfaces is not None:
        surfaces.open(
            f"memory_candidate:{inserted.lastrowid}", "memory_candidate", "client", ids[-1],
            {"category": kind, "rule": rule, "scope": item,
             "reason": "请核实提炼内容与适用范围"},
            ref=str(inserted.lastrowid), db=db,
        )
    return bool(inserted.rowcount)


def decide(store, surfaces, row, action, revision, value):
    with store.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        current = db.execute("SELECT revision,state FROM surface WHERE id=?", (row["id"],)).fetchone()
        candidate = db.execute("SELECT * FROM memory_candidate WHERE id=?", (row["ref"],)).fetchone()
        if (not current or current["revision"] != revision or not candidate
                or candidate["state"] != "pending"):
            return False
        if action == "reject":
            db.execute("UPDATE memory_candidate SET state='rejected' WHERE id=?", (candidate["id"],))
            surfaces.finish(row["id"], "已拒绝", "未保存", db=db)
            return True
        rule = value.strip() if action == "edit" and isinstance(value, str) else (
            candidate["rule"] if action == "accept" else ""
        )
        if not 1 <= len(rule) <= 500:
            raise UserError("请输入 1 至 500 字的记忆内容。")
        source = message(db, "用户", "确认记忆：" + rule, candidate["item"],
                         detail={"memory": True, "sources": json.loads(candidate["evidence"])})
        memory = db.execute(
            """INSERT INTO memory(item,rule,enabled,source,kind,origin)
               VALUES (?,?,1,?,?,'confirmed')""",
            (candidate["item"], rule, source, candidate["kind"]),
        ).lastrowid
        db.execute("UPDATE memory_candidate SET state='accepted',memory=? WHERE id=?",
                   (memory, candidate["id"]))
        surfaces.finish(row["id"], "已接受", "已保存：" + rule, db=db)
        return True
