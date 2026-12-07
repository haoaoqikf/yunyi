"""观察脚本只提交事实；核心按任务的投递策略写时间线与通知。"""

import json
import math
import re
from datetime import datetime, timezone

from .storage import message

IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]*")
TIMESTAMP = re.compile(
    r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
    re.ASCII,
)
EVENT_FIELDS = {"kind", "version", "id", "source", "subject", "type", "time", "facts"}


def _identifier(value, limit):
    return isinstance(value, str) and len(value) <= limit and bool(IDENTIFIER.fullmatch(value))


def _fact(value):
    if isinstance(value, str):
        return len(value) <= 240 and all(character.isprintable() for character in value)
    if type(value) is float:
        return math.isfinite(value)
    if type(value) is int:
        return abs(value) <= 2**53 - 1  # 两端可精确交换的整数
    return value is None or type(value) is bool


def validate_event(event):
    if (event.keys() != EVENT_FIELDS or type(event["version"]) is not int or event["version"] != 1
            or any(not _identifier(event[key], 160 if key == "id" else 96)
                   for key in ("id", "source", "subject"))
            or event["type"] not in ("alert", "recovered")
            or not isinstance(event["time"], str) or not TIMESTAMP.fullmatch(event["time"])
            or not isinstance(event["facts"], dict) or not 1 <= len(event["facts"]) <= 12
            or any(not _identifier(key, 64) or not _fact(value) for key, value in event["facts"].items())):
        raise ValueError("invalid observation event")
    try:
        stamp = datetime.fromisoformat(event["time"]).astimezone(timezone.utc)
    except (ValueError, OverflowError) as exc:
        raise ValueError("invalid observation time") from exc
    return {**event, "time": stamp.isoformat(timespec="microseconds")}


def recent(db, task):
    rows = db.execute(
        """SELECT source,id,subject,type,time,facts,disposition,message
           FROM observation_event WHERE task=? ORDER BY rowid DESC LIMIT 20""", (task,),
    )
    return [{**row, "facts": json.loads(row["facts"])} for row in rows]


def _plain(value):
    # 外部事实不携带 Markdown 链接、资源引用或布局。
    return re.sub(r"([\\`*_{}\[\]<>()#+.!|~:-])", r"\\\1",
                  str(value).replace("\r", " ").replace("\n", " "))


def _display_facts(event):
    facts = event["facts"]
    lines = []
    rendered = set()
    if event["source"] == "local-device" and event["subject"] in {"memory", "physical-memory"}:
        for key, label in (("usage_percent", "当前使用率"), ("threshold_percent", "阈值")):
            value = facts.get(key)
            if type(value) in (float, int) and 0 <= value <= 100:
                number = int(value) if int(value) == value else value
                lines.append(f"{label}：{_plain(number)}%")
                rendered.add(key)
    lines.extend(f"{_plain(key)}：{_plain(value)}" for key, value in facts.items() if key not in rendered)
    return "；".join(lines)


def record(db, task, run, event):
    """与运行记录同事务处理事件。只有已登记任务可以调用。"""
    ident = (task["id"], event["source"], event["id"])
    if db.execute("SELECT 1 FROM observation_event WHERE task=? AND source=? AND id=?", ident).fetchone():
        return None
    previous = db.execute(
        """SELECT type,time FROM observation_event
           WHERE task=? AND source=? AND subject=? AND disposition!='stale'
           ORDER BY time DESC LIMIT 1""", (task["id"], event["source"], event["subject"]),
    ).fetchone()
    opened = previous is not None and previous["type"] == "alert"
    if previous is not None and event["time"] <= previous["time"]:
        disposition = "stale"
    elif event["type"] == "alert":
        disposition = "ongoing" if opened else "opened"
    else:
        disposition = "recovered" if opened else "unchanged"

    mid = None
    label = "检测到异常" if disposition == "opened" else "已恢复"
    summary = f"「{task['name']}」{label}"
    if task["delivery"] != "silent" and disposition in {"opened", "recovered"}:
        facts = _display_facts(event)
        mid = message(db, "云仪", f"{_plain(summary)}。{facts}", detail={
            "background_task": task["id"], "source": event["source"], "run": run,
            "observation": {key: event[key] for key in ("id", "subject", "type", "time", "facts")},
        })
    db.execute(
        """INSERT INTO observation_event(task,source,id,subject,type,time,facts,run,disposition,message)
           VALUES (?,?,?,?,?,?,?,?,?,?)""",
        (*ident, event["subject"], event["type"], event["time"],
         json.dumps(event["facts"], ensure_ascii=False, allow_nan=False), run, disposition, mid),
    )
    if mid is not None and disposition == "opened" and task["delivery"] == "notification":
        return {"message": mid, "item": None, "text": summary[:200]}
    return None
