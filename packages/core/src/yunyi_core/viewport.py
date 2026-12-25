"""Browser-measured layout context, separate from the user message."""

import json


def validate_viewport(value):
    if not isinstance(value, dict) or not {"width", "height"} <= value.keys() or not value.keys() <= {"width", "height", "device"} or ("device" in value and value["device"] not in ("mobile", "desktop")):
        return None
    width, height = value["width"], value["height"]
    if not all(type(size) is int and 1 <= size <= 8192 for size in (width, height)):
        return None
    return {"width": width, "height": height, **({"device": value["device"]} if "device" in value else {})}


def question_viewport(store, question):
    if question is None:
        return None
    with store.connect() as db:
        row = db.execute("SELECT detail FROM message WHERE id=? AND role='用户'", (question,)).fetchone()
    try:
        detail = json.loads(row[0]) if row and row[0] else {}
    except (TypeError, ValueError):
        return None
    return validate_viewport(detail.get("viewport")) if isinstance(detail, dict) else None
