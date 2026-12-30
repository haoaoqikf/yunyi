"""时间线读取与有界展示投影。"""
import json


from .answer_page import refresh_legacy_page
from .semantic_page import with_semantic_page
from .components import current_detail
from .resources import Resources
from .surfaces import page as surface_page


def timeline(db, at=None):
    messages = []
    latest = db.execute("SELECT COALESCE(MAX(id),0) FROM message").fetchone()[0]
    for row in db.execute(
        "SELECT * FROM message WHERE id<=? ORDER BY id DESC LIMIT 101",
        (latest if at is None else at,),
    ):
        data = dict(row)
        data["detail"] = current_detail(json.loads(data["detail"])) if data["detail"] else {}
        data["resources"] = []
        messages.append(data)
    page = list(reversed(messages[:100]))
    refs = Resources.message_refs(db, [item["id"] for item in page])
    # Upgrade legacy unanchored visual layouts on projection, with the actual
    # parent request so explicit literal/reading instructions remain honored.
    # No saved answer, panel, resource, or manual layout is changed.
    candidates = [item for item in page if item["role"] == "云仪" and item["status"] == "完成"
                  and item["reply_to"] and item["detail"].get("components")
                  and (not item["detail"].get("answer_page") or
                       isinstance(item["detail"]["answer_page"], dict) and
                       item["detail"]["answer_page"].get("document") and
                       item["detail"]["answer_page"].get("source") == "fallback")]
    parents = {}
    if candidates:
        ids = list({item["reply_to"] for item in candidates})
        parents = {row["id"]: row["body"] for row in db.execute(
            f"SELECT id, body FROM message WHERE role='用户' AND id IN ({','.join('?' for _ in ids)})", ids)}
    for item in page:
        item["resources"] = refs.get(item["id"], [])
    for item in candidates:
        if item["reply_to"] in parents and not any(ref.get("inline_visual") for ref in item["resources"]):
            item["detail"] = refresh_legacy_page(parents[item["reply_to"]], item["body"], item["detail"])
    for item in page:
        detail = item["detail"]
        if item["role"] == "云仪" and not detail.get("figure_layout_edits") and isinstance(detail.get("answer_page"), dict):
            detail["answer_page"] = with_semantic_page(detail["answer_page"], item["body"])
    return {
        "messages": page,
        "older": len(messages) > 100,
        "newer": at is not None and latest > at,
        "items": [
            dict(r)
            for r in db.execute("""SELECT i.*, (SELECT MAX(id) FROM message
                  WHERE item=i.id) AS last_message FROM item i ORDER BY i.id""")
        ],
        "memories": [dict(r) for r in db.execute("SELECT * FROM memory ORDER BY id")],
        "tasks": [dict(r) for r in db.execute("SELECT * FROM delegation ORDER BY id")],
        "surfaces": surface_page(db, page),
    }


def compact_timeline_messages(messages, *, keep_latest=False):
    """Project older prompts for a desktop reader after all core consumers."""
    latest = next((m["id"] for m in reversed(messages)
                   if m["role"] == "用户" and not m["detail"].get("navigation")), None) if keep_latest else None
    return [
        {**m, "body": m["body"][:512], "body_preview": True}
        if m["role"] == "用户" and m["id"] != latest and m["status"] != "发送中"
        and len(m["body"]) > 2048
        else m
        for m in messages
    ]
