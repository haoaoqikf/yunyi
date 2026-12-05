"""Acceptance fixture for read-only rescheduling of an explicit timetable.

Published course slots and availability remain unchanged. Candidate allocations,
locks and adopted disruptions live only in the selected working plan.
"""
import csv
import io
import re
from collections import defaultdict
from copy import deepcopy
from zipfile import ZipFile

from yunyi_core.errors import UserError
from yunyi_core.supply_analysis import _clean, _evidence

TITLE = "补课协调"
ACTION_LABELS = {"lock": "锁定课程", "propose_closure": "记录停用变更",
                 "adopt_closure": "采纳停用变更", "retry": "重试核对"}
COLS = (("course", "课程"), ("current", "原安排"), ("assignment", "建议安排"),
        ("status", "状态"), ("alternatives", "可选安排"))
SCHEMA = {
    "course": ("course_id", "title", "teacher_id", "class_id", "enrollment", "slot_id", "room_id"),
    "teacher": ("teacher_id", "slot_id"),
    "room": ("room_id", "slot_id", "capacity"),
    "closure": ("room_id", "event_id"),
}
TOKEN = r"[A-Za-z0-9][A-Za-z0-9_.-]{0,39}"
MAX_ROWS = 500
MAX_COURSES = 36
MAX_RESCHEDULE = 18
MAX_CHOICES = 400
MAX_SEARCH = 150_000


def matches(text):
    return bool(re.search(r"排课|补课|调课|reschedul(?:e|ing)|timetable", text, re.I))


def initial_selection(text):
    return {"locks": {}, "baseline": {}, "closures": {}, "focus": None}


def _token(value, field):
    text = _clean(value)
    if not re.fullmatch(TOKEN, text):
        raise UserError(f"{field}必须是 1–40 位字母、数字或 ._- 编号。")
    return text.upper()


def _count(value, field):
    text = _clean(value)
    if not re.fullmatch(r"[1-9][0-9]{0,3}", text):
        raise UserError(f"{field}必须是 1–9999 的整数。")
    return int(text)


def _table(source, sheet, iterator):
    rows = iter(iterator)
    headers = [_clean(value).casefold() for value in next(rows, ())]
    while headers and not headers[-1]:
        headers.pop()
    if not headers:
        return None
    roles = [role for role, fields in SCHEMA.items() if set(fields) <= set(headers)]
    if not roles:
        return None
    # A course includes teacher_id/slot_id; on that recognized schema it is
    # never also treated as an availability table.
    role = "course" if "course" in roles else roles[0]
    if len(headers) > 40 or len(headers) != len(set(headers)) or (len(roles) > 1 and role != "course"):
        raise UserError("排课表头重复、过多或含有多个不同表类型。")
    indices = {field: headers.index(field) for field in SCHEMA[role]}
    result = []
    for number, row in enumerate(rows, 2):
        if number > MAX_ROWS + 1:
            raise UserError("单张排课来源最多 500 条记录。")
        if not any(_clean(cell) for cell in row):
            continue
        if any(i >= len(row) for i in indices.values()):
            raise UserError("排课来源有不完整记录。")
        result.append(({k: row[i] for k, i in indices.items()},
                       _evidence(source, (f"{sheet} · " if sheet else "") + f"第 {number} 行")))
    return role, result


def _source_tables(source, data):
    try:
        if source["suffix"] == ".csv":
            tab = _table(source, "", csv.reader(io.StringIO(data.decode("utf-8-sig")), strict=True))
            return [tab] if tab else []
        if source["suffix"] != ".xlsx":
            raise UserError("排课仅支持含标准表头的 XLSX 和 CSV 来源。")
        from openpyxl import load_workbook

        with ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            if len(entries) > 256 or sum(x.file_size for x in entries) > 32 * 1024 * 1024:
                raise UserError("工作簿解包范围过大。")
        book = load_workbook(io.BytesIO(data), read_only=True, data_only=True, keep_links=False)
        try:
            if len(book.worksheets) > 16:
                raise UserError("排课来源工作簿最多 16 张工作表。")
            result = []
            for sheet in book.worksheets:
                if (sheet.max_row or 0) > MAX_ROWS + 1 or (sheet.max_column or 0) > 40:
                    raise UserError("排课工作表范围过大。")
                tab = _table(source, sheet.title, sheet.iter_rows(values_only=True, max_col=40))
                if tab:
                    result.append(tab)
            return result
        finally:
            book.close()
    except UserError:
        raise
    except Exception as exc:
        raise UserError("有排课来源无法读取，未生成课程安排。") from exc


def _parse(sources, read):
    tables = defaultdict(list)
    for source in sources:
        parsed = _source_tables(source, read(source["resource"]))
        if not parsed:
            raise UserError(f"未识别排课来源：{source['resource']['name']}。")
        for role, rows in parsed:
            tables[role].extend(rows)
    if any(not tables[role] for role in SCHEMA):
        raise UserError("请提供课程表、教师可用时间、教室可用时间与容量、停用教室四类记录。")
    if sum(len(rows) for rows in tables.values()) > MAX_ROWS * 3 or len(tables["course"]) > MAX_COURSES:
        raise UserError("排课来源超出本次工作台范围。")
    courses, teachers, rooms, closures = {}, {}, {}, {}
    for row, evidence in tables["course"]:
        key = _token(row["course_id"], "课程")
        title = _clean(row["title"])
        if key in courses or not title or len(title) > 100:
            raise UserError("课程编号必须唯一，且课程名称须为 1–100 字。")
        courses[key] = {
            "title": title, "teacher": _token(row["teacher_id"], "教师"),
            "group": _token(row["class_id"], "班级"), "size": _count(row["enrollment"], "人数"),
            "original": (_token(row["slot_id"], "时段"), _token(row["room_id"], "教室")),
            "evidence": evidence,
        }
    for row, evidence in tables["teacher"]:
        key = (_token(row["teacher_id"], "教师"), _token(row["slot_id"], "时段"))
        teachers.setdefault(key, evidence)
    for row, evidence in tables["room"]:
        key = (_token(row["slot_id"], "时段"), _token(row["room_id"], "教室"))
        size = _count(row["capacity"], "容量")
        if key in rooms and rooms[key][0] != size:
            raise UserError(f"教室 {key[1]} 在 {key[0]} 有相互矛盾的容量。")
        rooms.setdefault(key, (size, evidence))
    known = {room for _, room in rooms} | {course["original"][1] for course in courses.values()}
    for row, evidence in tables["closure"]:
        key = _token(row["room_id"], "教室")
        if key not in known:
            raise UserError(f"停用记录中的教室 {key} 不在课表或资源表内。")
        closures.setdefault(key, {**evidence, "excerpt": f"停用记录：{_token(row['event_id'], '事件')}"})
    return courses, teachers, rooms, closures, known


def apply(action, payload, previous, snapshot):
    if action not in {"lock", "propose_closure", "adopt_closure", "retry"}:
        raise UserError("当前排课工作台不支持该操作。")
    if action == "retry":
        return deepcopy(previous)
    if snapshot.get("status") != "complete":
        raise UserError("当前安排未完成，请等待结果再调整。")
    result = deepcopy(previous)
    result["baseline"] = deepcopy(snapshot.get("assignments", {}))
    if action == "lock":
        course = _token(payload.get("courseId"), "课程")
        assignment = result["baseline"].get(course)
        if not assignment or course not in snapshot.get("affectedCourses", []):
            raise UserError("只能锁定已有有效补课建议的课程。")
        if result["locks"].get(course) == assignment:
            return None
        result["locks"][course] = assignment
        result["focus"] = course
        return result
    room = _token(payload.get("roomId"), "教室")
    if room not in snapshot.get("roomIds", []):
        raise UserError("该教室不在当前工作台。")
    event = result["closures"].get(room)
    if action == "propose_closure":
        if event or room in snapshot.get("initialClosures", []):
            return None  # Scope is the timetable—not the sender/URL or external event ID.
        source = _clean(payload.get("source"))
        if not source or len(source) > 100 or any(ord(c) < 32 for c in source):
            raise UserError("停用建议需要明确来源（最多 100 字）。")
        result["closures"][room] = {"state": "pending", "source": source}
        return result
    if not event:
        raise UserError("还没有这间教室的待采纳停用建议。")
    if event["state"] == "adopted":
        return None
    event["state"] = "adopted"
    return result


def followup(text, previous, snapshot):
    text = text.strip().rstrip("。！!")
    if text in {"重新排课", "重排补课", "重试排课"}:
        return apply("retry", {}, previous, snapshot)
    patterns = [
        (rf"锁定(?:课程)?\s*({TOKEN})", "lock", "courseId"),
        (rf"采纳(?:教室)?\s*({TOKEN})\s*(?:的)?停用(?:建议)?", "adopt_closure", "roomId"),
        (rf"(?:收到|记录)(?:教室)?\s*({TOKEN})\s*(?:的)?停用(?:建议)?[，,；;]\s*来源[:：]\s*(.+)",
         "propose_closure", "roomId"),
    ]
    for pattern, action, field in patterns:
        if match := re.fullmatch(pattern, text):
            payload = {field: match[1]}
            if action == "propose_closure":
                payload["source"] = match[2]
            return apply(action, payload, previous, snapshot)
    return None


def _keys(item, assignment):
    slot, room = assignment
    return ((slot, "room", room), (slot, "teacher", item["teacher"]), (slot, "class", item["group"]))


def _fit(occupied, course, candidate):
    return all(key not in occupied for key in _keys(course, candidate))


def _solve(courses, free, occupied):
    if sum(map(len, free.values())) > MAX_CHOICES:
        raise UserError("候选安排过多，请缩小补课范围。")
    todo = sorted((key for key, choices in free.items() if choices), key=lambda key: (len(free[key]), key))
    best, turns = {}, 0

    def search(index, taken, selected):
        nonlocal best, turns
        turns += 1
        if turns > MAX_SEARCH:
            raise UserError("候选冲突过多，无法确认最优安排；请缩小范围或锁定有效课程。")
        if len(best) == len(todo) or len(selected) + len(todo) - index <= len(best):
            return
        if index == len(todo):
            best = dict(selected)
            return
        key = todo[index]
        item = courses[key]
        for candidate in free[key]:
            if _fit(taken, item, candidate):
                selected[key] = candidate
                search(index + 1, taken | set(_keys(item, candidate)), selected)
                del selected[key]
                if len(best) == len(todo):
                    return
        search(index + 1, taken, selected)

    if todo:
        search(0, occupied, {})
    return best


def project(sources, selection, read):
    courses, teachers, rooms, initial, known = _parse(sources, read)
    pending = {room: event for room, event in selection["closures"].items() if event["state"] == "pending"}
    adopted = {room: event for room, event in selection["closures"].items() if event["state"] == "adopted"}
    closed = set(initial) | set(adopted)
    affected = [key for key, course in sorted(courses.items()) if course["original"][1] in closed]
    if len(affected) > MAX_RESCHEDULE:
        raise UserError("受影响课程超过 18 场，请按批次调整。")
    occupied, placed = set(), {}
    for key, course in sorted(courses.items()):
        if key in affected:
            continue
        old = course["original"]
        if not _fit(occupied, course, old):
            raise UserError("原课程表已有老师、班级或教室时段冲突，请先纠正来源。")
        placed[key] = old
        occupied.update(_keys(course, old))

    def eligible(course, pair):
        return (pair[1] not in closed and pair in rooms and rooms[pair][0] >= course["size"]
                and (course["teacher"], pair[0]) in teachers)

    # Prefer manual locks, then preserve healthy results from the previous
    # revision. Only courses actually displaced by a closure re-enter search.
    for planned in (selection["locks"], selection["baseline"]):
        for key in affected:
            if key in placed or key not in planned:
                continue
            pair = tuple(planned[key])
            course = courses[key]
            if eligible(course, pair) and _fit(occupied, course, pair):
                placed[key] = pair
                occupied.update(_keys(course, pair))
    remaining = {key: [pair for pair in sorted(rooms)
                       if eligible(courses[key], pair) and _fit(occupied, courses[key], pair)]
                 for key in affected if key not in placed}
    changes = _solve(courses, remaining, occupied)
    for key, pair in changes.items():
        placed[key] = pair
        occupied.update(_keys(courses[key], pair))
    rows, drafts = [], []
    for key in affected:
        course = courses[key]
        pair = placed.get(key)
        original_slot, original_room = course["original"]
        closure = initial.get(original_room, {
            "label": f"教室 {original_room} 停用", "locator": "已采纳的停用建议",
            "excerpt": adopted.get(original_room, {}).get("source", ""),
        })
        evidence = [course["evidence"], closure]
        others = occupied - set(_keys(course, pair)) if pair else occupied
        alternatives = [f"{alt[0]} · {alt[1]}" for alt in sorted(rooms)
                        if alt != pair and eligible(course, alt) and _fit(others, course, alt)][:2]
        if pair:
            evidence.extend([teachers[(course["teacher"], pair[0])], rooms[pair][1]])
            drafts.append({"courseId": key, "text": f"{course['title']}（{key}）补课：{pair[0]}，教室 {pair[1]}。"})
        elif not any(eligible(course, alt) for alt in rooms):
            evidence.append({"label": "约束检查", "locator": "未找到满足教师时段和容纳人数且未停用的教室"})
        else:
            evidence.append({"label": "约束检查", "locator": "剩余候选时段均会与班级、老师或教室冲突"})
        locked = pair is not None and selection["locks"].get(key) == list(pair)
        rows.append({"key": key, "values": {
            "course": f"{key} · {course['title']}", "current": f"{original_slot} · {original_room}",
            "assignment": f"{pair[0]} · {pair[1]}" if pair else "—",
            "status": "已锁定" if locked else ("可安排" if pair else "待人工协调"),
            "alternatives": "；".join(alternatives) if alternatives else "—",
        }, "evidence": evidence})
    return {
        "columns": [{"key": key, "label": label} for key, label in COLS], "rows": rows,
        "summary": (f"{len(drafts)} 场可安排，{len(affected) - len(drafts)} 场待人工协调。"
                    "通知仅为草稿，不发送，不修改原课表。"),
        "controls": [{"id": "lock", "label": "锁定", "payload": {"courseId": row["key"]},
                      "rowKey": row["key"]} for row in rows if row["values"]["status"] == "可安排"],
        "notices": [{"key": room, "text": f"{room} 停用", "note": event["source"],
                     "action": {"id": "adopt_closure", "label": "采纳变更", "payload": {"roomId": room}}}
                    for room, event in sorted(pending.items())],
        "drafts": {"title": "通知草稿（未发送）",
                   "items": [{"key": item["courseId"], "text": item["text"]} for item in drafts]},
        "state": {
            "noticeDraft": drafts, "pendingClosures": [{"roomId": room, "source": event["source"]}
                                                        for room, event in sorted(pending.items())],
            "assignments": {key: list(placed[key]) for key in affected if key in placed},
            "affectedCourses": affected, "roomIds": sorted(known), "initialClosures": sorted(initial),
            "focus": selection["focus"],
        },
    }
