"""Read-only history over existing messages and registered resource references."""
import json

from .errors import UserError
from .resources import Resources


_TURNS = """
WITH latest_replies AS (
  SELECT reply_to, MAX(id) AS id FROM message
  WHERE role='云仪' AND reply_to IS NOT NULL GROUP BY reply_to
), turns AS (
  SELECT q.id AS question, q.body AS title, q.created, a.id AS reply,
         COALESCE(a.body, '') AS answer,
         CASE WHEN json_valid(a.detail) THEN json_extract(a.detail, '$.workbench') END AS analysis,
         CASE WHEN json_valid(a.detail) THEN json_extract(a.detail, '$.structured') END AS structured
  FROM message q
  LEFT JOIN latest_replies last ON last.reply_to=q.id
  LEFT JOIN message a ON a.id=last.id
  WHERE q.role='用户'
), grouped_turns AS (
  SELECT *, CASE WHEN typeof(analysis)='integer' AND analysis>0 THEN 'analysis'
                 WHEN typeof(structured)='integer' AND structured>0 THEN 'structured' ELSE 'turn' END AS kind,
         CASE WHEN typeof(analysis)='integer' AND analysis>0 THEN analysis
              WHEN typeof(structured)='integer' AND structured>0 THEN structured ELSE question END AS identity
  FROM turns
)
"""


def search(db, query="", before=None):
    if not isinstance(query, str) or len(query) > 120:
        raise UserError("历史搜索最多 120 个字符。")
    if before is not None and (type(before) is not int or before <= 0):
        raise UserError("历史分页位置无效。")
    terms = json.dumps(query.casefold().split()[:12], ensure_ascii=False)
    rows = db.execute(_TURNS + """
      , matching AS (
        SELECT DISTINCT t.kind,t.identity FROM grouped_turns t
        WHERE NOT EXISTS (
          SELECT 1 FROM json_each(?) word
          WHERE instr(lower(t.title),word.value)=0 AND instr(lower(t.answer),word.value)=0
            AND NOT EXISTS (
              SELECT 1 FROM message_resource mr
              JOIN resource_version v ON v.id=mr.resource AND v.version=mr.version
              WHERE mr.message IN (t.question,t.reply) AND instr(lower(v.name),word.value)>0
            )
        )
      ), groups AS (
        SELECT t.kind,t.identity,MIN(t.question) AS first,MAX(t.question) AS latest,COUNT(*) AS turns
        FROM grouped_turns t JOIN matching f ON f.kind=t.kind AND f.identity=t.identity
        GROUP BY t.kind,t.identity
      )
      SELECT g.kind,g.identity,g.latest,g.turns,q.body AS title,q2.created
      FROM groups g JOIN message q ON q.id=g.first JOIN message q2 ON q2.id=g.latest
      WHERE (? IS NULL OR g.latest<?) ORDER BY g.latest DESC LIMIT 25
    """, (terms, before, before)).fetchall()
    items = [{"kind": r["kind"], "id": r["identity"], "title": r["title"][:280],
              "updated": r["created"], "turns": r["turns"]} for r in rows[:24]]
    return {"history": {"items": items, "before": rows[23]["latest"] if len(rows) > 24 else None}}


def inspect(db, kind, id, before=None):
    if kind not in ("analysis", "structured", "turn") or type(id) is not int or id <= 0:
        raise UserError("历史条目无效。")
    if before is not None and (type(before) is not int or before <= 0):
        raise UserError("历史分页位置无效。")
    rows = db.execute(_TURNS + """
      SELECT question,title,created,reply,answer FROM grouped_turns
      WHERE kind=? AND identity=? AND (? IS NULL OR question<?)
      ORDER BY question DESC LIMIT 25
    """, (kind, id, before, before)).fetchall()
    ids = [key for row in rows[:24] for key in (row["question"], row["reply"]) if key is not None]
    refs = Resources.message_refs(db, ids)
    items = [{
        "id": row["question"], "question": row["title"][:12000], "answer": row["answer"][:20000],
        "created": row["created"],
        "resources": list({(ref["id"], ref["version"]): ref for key in (row["question"], row["reply"])
                           for ref in refs.get(key, [])}.values())[:24],
    } for row in rows[:24]]
    return {"historyDetail": {"items": items, "before": rows[23]["question"] if len(rows) > 24 else None}}
