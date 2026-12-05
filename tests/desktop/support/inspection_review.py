"""Evidence-backed, read-only renovation inspection over explicit manifests.

Photos are treated as observations with provenance, not classified by filename or
by a model. An observation supplied by a site worker can be corrected by the operator.
"""

import copy
import io
import json
import math
import re
from collections import OrderedDict, defaultdict
from concurrent.futures import ThreadPoolExecutor
from threading import Lock

from yunyi_core.errors import UserError

TITLE = "装修验收"
COLS = (("room", "房间"), ("finding", "验收问题"), ("state", "状态"))
ACCEPTS_APPEND = True
ACTION_LABELS = {"select_finding": "定位证据", "select_region": "选择区域", "retry_plan": "重试图纸"}
SUPPORTED = {".json", ".pdf", ".png", ".jpg", ".jpeg"}
_ID = r"[A-Za-z0-9][A-Za-z0-9_.-]{0,59}"
_SHA = re.compile(r"[0-9a-f]{64}")
_RETRY_CACHE = OrderedDict()
_CACHE_LOCK = Lock()
_STATES = {"remediate": "待整改", "reinspect": "待复验", "unknown": "证据不足"}


def matches(text):
    return bool(re.search(r"装修验收|竣工验收|整改复验|户型图.*(?:验收|整改)|inspection\s+review", text, re.I))


def append_matches(text):
    return bool(re.search(r"新增复验照片|更新整改清单", text))


def initial_selection(text):
    selection = {"plan": None, "corrections": {}, "selectedFinding": None, "selectedRegion": None}
    return followup(text, selection, None) or selection


def followup(text, previous, snapshot):
    result = {**{name: value for name, value in previous.items() if name != "_retryPlan"},
              "corrections": dict(previous["corrections"])}
    room_change = re.search(rf"(?:把|将)照片\s*({_ID})\s*从\s*([^\s，,。；]+)\s*改(?:到|为|成)\s*([^\s，,。；]+)", text)
    finding = re.search(rf"查看问题\s*({_ID})", text)
    plan = re.search(rf"(?:切换|改用|查看)(?:到|为)?图纸(?:版本)?\s*({_ID})", text)
    if room_change:
        photo, origin, destination = room_change.groups()
        if photo in result["corrections"]:
            origin = result["corrections"][photo]["from"]
        result["corrections"][photo] = {"from": origin, "to": destination}
    if finding:
        result["selectedFinding"] = finding[1]
        result["selectedRegion"] = None
    if plan:
        result["plan"] = plan[1]
    if not (room_change or finding or plan or re.search(r"新增复验照片|更新整改清单|重新计算|重新验收", text)):
        return None
    if len(result["corrections"]) > 80:
        raise UserError("单个验收工作台最多保留 80 处人工归属。")
    return result


def apply(action, payload, previous, snapshot):
    if action == "retry_plan" and payload == {}:
        if not snapshot or not snapshot.get("spatial", {}).get("planError"):
            raise UserError("当前没有失败的图纸可重试。")
        return {**previous, "_retryPlan": True}
    if action not in ("select_finding", "select_region") or not isinstance(payload, dict) or set(payload) != {"key"}:
        raise UserError("不支持的验收操作。")
    key = _id(payload["key"])
    selected = {name: value for name, value in previous.items() if name != "_retryPlan"}
    if action == "select_region":
        if not snapshot or not any(room["id"] == key for room in snapshot.get("spatial", {}).get("regions", [])):
            raise UserError("未找到指定区域。")
        return {**selected, "selectedFinding": None, "selectedRegion": key}
    if not snapshot or not any(row["key"] == key for row in snapshot.get("rows", [])):
        raise UserError("未找到指定的问题。")
    return {**selected, "selectedFinding": key, "selectedRegion": None}


def _check(condition, hint):
    if not condition:
        raise UserError(f"验收材料无效：{hint}。")


def _id(value):
    _check(isinstance(value, str) and bool(re.fullmatch(_ID, value)), "编号缺失或格式不正确")
    return value


def _label(value):
    _check(isinstance(value, str) and 0 < len(value.strip()) <= 160, "文字描述为空或过长")
    return value.strip()


def _sha(value):
    _check(isinstance(value, str) and _SHA.fullmatch(value), "原件必须使用有效 SHA-256 关联")
    return value


def _read_manifest(source, read):
    raw = read(source["resource"])
    _check(len(raw) <= 256 * 1024, "清单不能超过 256 KB")
    try:
        def unique(pairs):
            result = {}
            for name, item in pairs:
                _check(name not in result, "清单含重复字段")
                result[name] = item
            return result

        doc = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=unique)
    except (UnicodeError, ValueError, RecursionError) as exc:
        raise UserError("验收清单不是有效的 UTF-8 JSON。") from exc
    _check(isinstance(doc, dict) and doc.get("schema") == "yunyi-inspection-v1", "清单协议不匹配")
    for key, limit in (("plans", 8), ("findings", 80), ("photos", 100)):
        values = doc.get(key, [])
        _check(isinstance(values, list) and len(values) <= limit and all(isinstance(x, dict) for x in values),
               f"{key} 记录格式或数量超出限制")
    return doc


def _source(by_sha, sha, kinds):
    source = by_sha.get(_sha(sha))
    _check(source is not None and source["suffix"] in kinds, "清单引用的原件未上传或类型不符")
    return source


def _evidence(source, locator, excerpt=None, page=None):
    result = {"resource": source["resource"], "sha256": source["sha256"],
              "label": source["resource"]["name"], "locator": locator}
    if excerpt:
        result["excerpt"] = excerpt
    if page is not None:
        result["page"] = page
    return result


def _rooms(rows):
    _check(isinstance(rows, list) and 1 <= len(rows) <= 36, "图纸需要 1 至 36 个房间")
    result = {}
    for row in rows:
        _check(isinstance(row, dict), "房间必须是对象")
        key, label = _id(row.get("id")), _label(row.get("label"))
        _check(key not in result, "图纸含重复的房间编号")
        coords = {k: row.get(k) for k in ("x", "y", "width", "height")}
        _check(all(type(v) in (int, float) and 0 <= v <= 100 and math.isfinite(v) for v in coords.values()),
               "房间坐标必须在 0 到 100 之间")
        _check(coords["width"] >= 8 and coords["height"] >= 8 and coords["x"] + coords["width"] <= 100
               and coords["y"] + coords["height"] <= 100, "房间超出平面范围或过小")
        result[key] = dict(id=key, label=label, **coords)
    return result


def _check_plan(result, read):
    from pypdf import PdfReader
    inspection = result["spatial"]
    try:
        data = read(inspection["plan"])
        if not data.startswith(b"%PDF-"):
            raise ValueError("wrong original type")
        reader = PdfReader(io.BytesIO(data), strict=True)
        if reader.is_encrypted or not 1 <= len(reader.pages) <= 80:
            raise ValueError("unsupported page count")
    except Exception:
        # PDF decoders expose several format-specific exception classes.
        inspection["planError"] = "图纸原件暂时无法读取；照片和验收清单仍保留。"
        inspection["retryAction"] = "retry_plan"
    return {**result, "status": "partial" if inspection.get("planError") else "complete"}


def project(sources, selection, read):
    stage_key = (tuple(sorted((source["sha256"], source["resource"]["id"], source["resource"]["version"])
                              for source in sources)),
                 json.dumps({k: v for k, v in selection.items() if k != "_retryPlan"}, sort_keys=True))
    if selection.get("_retryPlan"):
        with _CACHE_LOCK:
            cached = copy.deepcopy(_RETRY_CACHE.get(stage_key)) if stage_key in _RETRY_CACHE else None
        if cached is not None:
            # Already verified photo and checklist semantics stay unchanged.
            return _check_plan(cached, read)
    by_sha = {}
    for source in sources:
        by_sha.setdefault(source["sha256"], source)
    manifest_sources = [s for s in by_sha.values() if s["suffix"] == ".json"]
    _check(1 <= len(manifest_sources) <= 8, "请上传验收清单 JSON")
    # Read independent, frozen evidence manifests in parallel. Original PDF and
    # photo bytes remain local and are shown by the normal resource preview.
    with ThreadPoolExecutor(max_workers=3) as pool:
        manifests = list(zip(manifest_sources, pool.map(lambda s: _read_manifest(s, read), manifest_sources)))
    plans, findings, photos = {}, {}, {}
    for manifest, doc in manifests:
        for raw in doc.get("plans", []):
            revision = _id(raw.get("version"))
            _check(revision not in plans and type(raw.get("approved")) is bool, "图纸版本重复或缺批准状态")
            plans[revision] = (_source(by_sha, raw.get("sha256"), {".pdf"}), _rooms(raw.get("rooms")), raw["approved"])
        for raw in doc.get("findings", []):
            key = _id(raw.get("id"))
            _check(key not in findings and len(findings) < 80, "问题编号重复或超出限制")
            room = _id(raw["room"]) if raw.get("room") is not None else None
            findings[key] = (_label(raw.get("label")), room, _label(raw.get("criterion")), manifest)
        for raw in doc.get("photos", []):
            key = _id(raw.get("id"))
            _check(key not in photos and len(photos) < 100, "照片编号重复或超出限制")
            photo = _source(by_sha, raw.get("sha256"), {".jpg", ".jpeg", ".png"})
            finding = _id(raw.get("finding"))
            room = _id(raw["room"]) if raw.get("room") is not None else None
            stage = raw.get("stage")
            _check(stage in ("initial", "repair"), "照片需要初查或整改阶段")
            photos[key] = (photo, finding, room, stage)
    _check(plans and findings, "至少需要一个图纸版本和一个问题")
    approved = [version for version, (_, _, valid) in plans.items() if valid]
    wanted = selection.get("plan")
    _check(wanted in plans if wanted else len(approved) == 1, "请指定图纸版本，或保留唯一批准的图纸")
    version = wanted or approved[0]
    plan, rooms, _ = plans[version]

    def room_id(value):
        if value in rooms:
            return value
        matches = [room for room, entry in rooms.items() if entry["label"] == value]
        _check(len(matches) == 1, "请给出唯一房间名称或编号")
        return matches[0]

    # Corrections may target a file referenced more than once; apply by bytes,
    # and refuse disagreeing declarations rather than arbitrarily choosing one.
    corrections = {}
    for key, change in selection["corrections"].items():
        _check(key in photos, "人工纠正指定的照片不在清单内")
        photo, _, room, _ = photos[key]
        original, corrected = room_id(change["from"]), room_id(change["to"])
        _check(room == original, "人工纠正的原房间与清单不符")
        existing = corrections.setdefault(photo["sha256"], corrected)
        _check(existing == corrected, "同一照片收到不同人工归属")
    seen, occurrences = {}, defaultdict(list)
    for key, (photo, finding, room, stage) in photos.items():
        _check(finding in findings and (room is None or room in rooms), "照片引用了未登记的问题或房间")
        digest = photo["sha256"]
        signature = (finding, room, stage)
        existing = seen.setdefault(digest, signature)
        _check(existing == signature, "相同照片被分配到不同问题、房间或阶段")
        effective_room = corrections.get(digest, room)
        if all(item[0]["sha256"] != digest for item in occurrences[finding]):
            occurrences[finding].append((photo, effective_room, stage, key))
    counts = defaultdict(int)
    rows = []
    for key, (label, declared_room, criterion, manifest) in findings.items():
        _check(declared_room is None or declared_room in rooms, "问题引用了未登记的房间")
        observations = occurrences[key]
        initial_rooms = {room for _, room, stage, _ in observations if stage == "initial" and room}
        # Only explicit photo provenance or human correction can establish the
        # room. A template's room name alone is not enough evidence.
        room = next(iter(initial_rooms)) if len(initial_rooms) == 1 else None
        repairs = any(r == room for _, r, stage, _ in observations if stage == "repair" and room)
        state = "reinspect" if repairs else "remediate" if room else "unknown"
        counts[state] += 1
        evidence = [_evidence(manifest, f"验收条款 · {key}", criterion),
                    _evidence(plan, f"图纸版本 {version}", page=1)]
        evidence.extend(_evidence(photo, f"{'整改' if stage == 'repair' else '初查'}照片 · {photo_id}",
                                  rooms[r]["label"] if r else "未记录房间")
                        for photo, r, stage, photo_id in observations)
        rows.append({"key": key, "values": {"room": rooms[room]["label"] if room else "待定位",
                     "finding": label, "state": _STATES[state]}, "regionKey": room, "evidence": evidence})
    selected = selection.get("selectedFinding")
    _check(selected is None or selected in findings, "未找到指定的问题")
    projected = {"rows": rows, "summary": "、".join(f"{counts[s]} 项{label}" for s, label in _STATES.items()) +
            "。整改照片仅进入待复验，不判定合格；未通知施工方。",
            "spatial": {"title": "验收户型示意图", "labelField": "finding", "statusField": "state", "plan": plan["resource"], "planVersion": version, "planSha": plan["sha256"],
                           "regions": list(rooms.values()), "selectedKey": selected,
                           "selectedRegion": selection.get("selectedRegion") if selection.get("selectedRegion") in rooms else None,
                           "selectAction": "select_finding", "selectRegionAction": "select_region"}}

    with _CACHE_LOCK:
        _RETRY_CACHE[stage_key] = copy.deepcopy(projected)
        _RETRY_CACHE.move_to_end(stage_key)
        while len(_RETRY_CACHE) > 8:
            _RETRY_CACHE.popitem(last=False)
    return _check_plan(projected, read)
