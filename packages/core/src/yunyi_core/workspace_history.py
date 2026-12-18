"""Read-only history over existing messages and registered resource references."""
from bisect import bisect_right
import json
import re
import unicodedata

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
  WHERE q.role='用户' AND json_extract(q.detail,'$.navigation') IS NOT 'view'
), grouped_turns AS (
  SELECT *, CASE WHEN typeof(analysis)='integer' AND analysis>0 THEN 'analysis'
                 WHEN typeof(structured)='integer' AND structured>0 THEN 'structured' ELSE 'turn' END AS kind,
         CASE WHEN typeof(analysis)='integer' AND analysis>0 THEN analysis
              WHEN typeof(structured)='integer' AND structured>0 THEN structured ELSE question END AS identity
  FROM turns
)
"""


def _fold(text):
    return unicodedata.normalize("NFC", text.casefold())


def search(db, query="", before=None):
    if not isinstance(query, str) or len(query) > 120:
        raise UserError("历史搜索最多 120 个字符。")
    if before is not None and (type(before) is not int or before <= 0):
        raise UserError("历史分页位置无效。")
    # SQLite lower() only folds ASCII; use the same normalization for the
    # query and stored text without moving ranking or pagination out of SQL.
    db.create_function("history_fold", 1, _fold, deterministic=True)
    normalized = _fold(query.strip())
    words = normalized.split()[:12]
    terms = json.dumps(words, ensure_ascii=False)
    rows = db.execute(_TURNS + """
      , candidates AS (
        SELECT t.*,
          (SELECT v.name FROM message_resource mr JOIN resource_version v
           ON v.id=mr.resource AND v.version=mr.version
           WHERE mr.message IN (t.question,t.reply) AND ? <> '' AND (instr(history_fold(v.name),?)>0 OR instr(?,history_fold(v.name))>0)
           ORDER BY v.name LIMIT 1) AS filename
        FROM grouped_turns t
        WHERE NOT EXISTS (
          SELECT 1 FROM json_each(?) word
          WHERE instr(replace(history_fold(t.title),' ',''),word.value)=0
            AND instr(replace(history_fold(t.answer),' ',''),word.value)=0
            AND NOT EXISTS (
              SELECT 1 FROM message_resource mr
              JOIN resource_version v ON v.id=mr.resource AND v.version=mr.version
              WHERE mr.message IN (t.question,t.reply) AND instr(history_fold(v.name),word.value)>0
            )
        )
      ), ranked AS (
        SELECT *, CASE WHEN filename IS NOT NULL THEN 3
                       WHEN ?<>'' AND instr(history_fold(title),?)>0 THEN 2
                       ELSE 1 END AS score
        FROM candidates
      ), hits AS (
        SELECT *, row_number() OVER (PARTITION BY kind,identity ORDER BY score DESC,question DESC) AS pick
        FROM ranked
      ), groups AS (
        SELECT h.kind,h.identity,MIN(t.question) AS first,MAX(t.question) AS latest,COUNT(*) AS turns
        FROM hits h JOIN grouped_turns t ON t.kind=h.kind AND t.identity=h.identity
        WHERE h.pick=1 GROUP BY h.kind,h.identity
      ), results AS (
        SELECT g.kind,g.identity,g.latest,g.turns,q.body AS title,q2.created,
               h.reply,h.answer,h.filename,h.score,h.title AS matched_title
        FROM groups g JOIN message q ON q.id=g.first JOIN message q2 ON q2.id=g.latest
        JOIN hits h ON h.kind=g.kind AND h.identity=g.identity AND h.pick=1
      )
      SELECT * FROM results
      WHERE ? IS NULL OR (score, latest) < (COALESCE((SELECT score FROM results WHERE latest=?),1),?)
      ORDER BY score DESC, latest DESC LIMIT 25
    """, (normalized, normalized, normalized, terms, normalized, normalized, before, before, before)).fetchall()
    items = []
    for row in rows[:24]:
        # Ranking still favors exact phrases. Select the excerpt separately:
        # a valid multi-term hit may match the question in a different order.
        matched_title = row["matched_title"]
        folded_title = _fold(matched_title).replace(" ", "") if words else ""
        in_question = bool(words) and all(word in folded_title for word in words)
        match = "file" if row["filename"] else "question" if in_question else "answer"
        source = row["filename"] or (matched_title if in_question else row["answer"])
        # Excerpts are plain text, never a second rendered copy of the answer or an internal URI.
        source = " ".join(re.sub(r"resource:[^\s)]+", "", source).split())
        folded_source = _fold(source)
        start = next((pos for word in words if
                      (pos := folded_source.find(word)) >= 0), 0)
        if start and not source.isascii():
            # Folding may expand ß or compose accents, so its offsets cannot
            # be used directly to trim the original, user-readable excerpt.
            start = bisect_right(range(len(source) + 1), start,
                                 key=lambda index: len(_fold(source[:index]))) - 1
        start = max(0, start - 30)
        excerpt = ("…" if start else "") + source[start:start+139] + ("…" if len(source) > start+139 else "")
        items.append({"kind": row["kind"], "id": row["identity"], "title": row["title"][:280],
                      "updated": row["created"], "turns": row["turns"],
                      "match": match,
                      "excerpt": excerpt, "filename": row["filename"], "reply": row["reply"]})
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
        "id": row["question"],
        "question": row["title"] if len(row["title"]) <= 2048 else row["title"][:512],
        **({"question_preview": True} if len(row["title"]) > 2048 else {}),
        "answer": row["answer"][:20000],
        **({"answer_preview": row["reply"]} if len(row["answer"]) > 20000 else {}),
        "created": row["created"],
        "resources": list({(ref["id"], ref["version"]): ref for key in (row["question"], row["reply"])
                           for ref in refs.get(key, [])}.values())[:24],
    } for row in rows[:24]]
    return {"historyDetail": {"items": items, "before": rows[23]["question"] if len(rows) > 24 else None}}
