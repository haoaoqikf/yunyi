"""Device-neutral answer graph. Content lives in existing body/components.

The compatibility page remains on the wire for older clients; a graph carries
only content references, reading order and semantic intent. No coordinates.
"""
import re

RELATIONS = ("sequence", "comparison", "explanation", "evidence", "composition", "independent")
IMPORTANCE = ("primary", "secondary", "detail")
ROLES = ("content", "reading", "heading")
ID = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,63}$")
FUTURE = re.compile(r"t(?:[0-9]|1[0-6])|v[1-6]|v:[^\r\n]{1,85}")

# Input is deliberately bounded but optional; malformed model plans never
# prevent delivery of the underlying text or validated visual components.
SEMANTIC_INPUT = {
    "type": "object",
    "properties": {
        "version": {"const": 1},
        "units": {"type": "array", "maxItems": 23, "items": {
            "type": "object", "properties": {
                "id": {"type": "string", "maxLength": 64},
                "items": {"type": "array", "minItems": 1, "maxItems": 16, "items": {"type": "string"}},
                "importance": {"enum": list(IMPORTANCE)}, "role": {"enum": list(ROLES)},
            }, "required": ["id", "items", "importance"],
        }},
        "relations": {"type": "array", "maxItems": 64, "items": {
            "type": "object", "properties": {"type": {"enum": list(RELATIONS)},
                "source": {"type": "string"}, "target": {"type": "string"}},
            "required": ["type", "source", "target"],
        }},
        "readingOrder": {"type": "array", "maxItems": 23, "items": {"type": "string"}},
    }, "required": ["version", "units", "relations", "readingOrder"],
}


def model_graph(value, blocks, visuals, *, pending=False):
    """Resolve model aliases to stable content IDs, with exact coverage."""
    if not isinstance(value, dict) or type(value.get("version")) is not int or value["version"] != 1:
        return None
    raw, relations, order = (value.get(key) for key in ("units", "relations", "readingOrder"))
    if not isinstance(raw, list) or not 1 <= len(raw) <= 23 or not isinstance(relations, list) or len(relations) > 64 or not isinstance(order, list):
        return None
    aliases = {f"v{index + 1}": ref for ref, index in visuals.items() if index is not None}
    units, ids, seen = [], set(), set()
    for entry in raw:
        if not isinstance(entry, dict):
            return None
        uid, items, importance, role = (entry.get("id"), entry.get("items"), entry.get("importance"), entry.get("role", "content"))
        if (not isinstance(uid, str) or not ID.fullmatch(uid) or uid in ids
                or not isinstance(items, list) or not 1 <= len(items) <= 16
                or importance not in IMPORTANCE or role not in ROLES
                or not all(isinstance(ref, str) and len(ref) <= 96 for ref in items)):
            return None
        refs = [aliases.get(ref, ref) for ref in items]
        if (len(set(refs)) != len(refs) or seen.intersection(refs)
                or any(ref not in blocks and not (pending and FUTURE.fullmatch(ref)) for ref in refs)):
            return None
        ids.add(uid)
        seen.update(refs)
        units.append({"id": uid, "items": refs, "importance": importance, "role": role})
    if (len(order) != len(ids) or not all(isinstance(uid, str) for uid in order) or set(order) != ids
            or not set(blocks).issubset(seen)):
        return None
    # Keep source text in its original sequence. Visuals may be positioned
    # according to their declared relationship without rewriting the prose.
    by_id = {unit["id"]: unit for unit in units}
    starts = [blocks[ref]["start"] for uid in order for ref in by_id[uid]["items"]
              if ref in blocks and "start" in blocks[ref]]
    if starts != sorted(starts):
        return None
    edges, keys = [], set()
    for edge in relations:
        if not isinstance(edge, dict):
            return None
        kind, source, target = edge.get("type"), edge.get("source"), edge.get("target")
        if (kind not in RELATIONS or not isinstance(source, str) or not isinstance(target, str)
                or source not in ids or target not in ids or source == target):
            return None
        key = (kind, source, target)
        if key not in keys:
            keys.add(key)
            edges.append({"type":kind, "source":source, "target":target})
    return {"version":1, "source":"model", "units":units, "relations":edges, "readingOrder":order}


def compat_regions(graph):
    """Legacy readers receive only a conservative projection of the graph."""
    by_id = {unit["id"]: unit for unit in graph["units"]}
    regions = []
    for uid in graph["readingOrder"]:
        unit = by_id[uid]
        items = unit["items"]
        if unit["role"] != "content":
            regions.extend({"kind":"flow", "items":[ref]} for ref in items)
        elif len(items) > 1:
            regions.append({"kind":"group", "items":items})
        else:
            if regions and regions[-1]["kind"] == "cards" and len(regions[-1]["items"]) < 16:
                regions[-1]["items"].extend(items)
            else:
                regions.append({"kind":"cards", "items":list(items)})
    return regions


_HEADING = re.compile(r"^(?:#{1,6}\s+[^\n]+|\*\*[^\n*]+\*\*)\s*$")
_BULLET = re.compile(r"^[-*+]\s+\*\*[^\n*]+\*\*(?:[:：]|\s|$)")
_SOURCE = re.compile(r"^(?:来源|参考资料|参考文献|数据来源|附录|Sources?|References?)(?:\s|[:：]|$)", re.I)


def _labeled_peers(body, block):
    """Only split unambiguous, same-level labeled list items; no rewriting."""
    value = body[block["start"]:block["end"]]
    if len(value) < 240 or not block.get("ready") or re.search(r"^\s*(?:```|~~~|>|\|)", value, re.M):
        return None
    lines = value.splitlines(keepends=True)
    starts, cursor, heading = [], 0, None
    for line in lines:
        item = line.strip()
        if _BULLET.match(line):
            starts.append(cursor)
        elif not item or (starts and line.startswith((" ", "\t"))):
            pass
        elif not starts and heading is None and _HEADING.fullmatch(item):
            heading = cursor
        else:
            return None
        cursor += len(line)
    if not 3 <= len(starts) <= 12:
        return None
    boundaries = [0, *starts, len(value)] if heading is not None else [0, *starts[1:], len(value)]
    return [(block["start"]+a,block["start"]+b, "heading" if heading is not None and i == 0 else "content")
            for i,(a,b) in enumerate(zip(boundaries,boundaries[1:])) if a < b]


def legacy_graph(page, body, *, pending=False):
    """Lossless adapter for old plans. No saved content is changed."""
    blocks = page["blocks"]
    units, edges, fragments, used = [], [], {}, set()
    remaining = sum(len(region["items"]) for region in page["regions"])
    for region in page["regions"]:
        peers = []
        for ref in region["items"]:
            if ref in used:
                continue
            used.add(ref)
            remaining -= 1
            block = blocks.get(ref)
            raw = body[block["start"]:block["end"]].strip() if block and "start" in block else ""
            clean = re.sub(r"^#{1,6}\s+|^\*\*|\*\*$", "", raw)
            role = "reading" if (ref == "t0" or _SOURCE.match(clean) or
                re.search(r"^\s*(?:```|~~~|>)", raw, re.M) or region["kind"] == "flow" and raw and not _HEADING.fullmatch(raw)) else "content"
            if _HEADING.fullmatch(raw):
                role = "heading"
            ranges = _labeled_peers(body, block) if block and "start" in block and not pending and role != "reading" else None
            if ranges and len(units) + len(ranges) + remaining <= 64:
                for i,(start,end,subrole) in enumerate(ranges):
                    fid = f"{ref}~{i}"
                    fragments[fid] = {"start":start,"end":end,"ready":True}
                    units.append({"id":fid,"items":[fid],"importance":"secondary","role":subrole})
                    if subrole == "content":
                        peers.append(fid)
            else:
                uid = ref
                primary = ref == "t0" or block is not None and "index" in block
                units.append({"id":uid,"items":[ref],"importance":"primary" if primary else "secondary","role":role})
                peers.append(uid)
        for a,b in zip(peers, peers[1:]):
            kind = "independent" if region["kind"] == "cards" else "explanation" if region["kind"] in ("main","group","chapter") else "sequence"
            edges.append({"type":kind,"source":a,"target":b})
    # Headings are semantic labels, not empty standalone cards. Bind a
    # detached title to the next visual/content; generated list headings
    # remain open above their peer collection.
    merged, remap = [], {}
    for i,unit in enumerate(units):
        if unit["role"] == "heading" and unit["id"] not in fragments and i+1 < len(units) and units[i+1]["role"] == "content":
            nxt = units[i+1]
            nxt["items"] = [*unit["items"],*nxt["items"]]
            remap[unit["id"]] = nxt["id"]
        else:
            merged.append(unit)
    ids = {unit["id"] for unit in merged}
    result_edges = []
    for edge in edges:
        a,b = remap.get(edge["source"],edge["source"]), remap.get(edge["target"],edge["target"])
        if a != b and a in ids and b in ids:
            candidate = {**edge,"source":a,"target":b}
            if candidate not in result_edges:
                result_edges.append(candidate)
    return {"version":1,"source":"legacy","units":merged,"relations":result_edges,
            "readingOrder":[u["id"] for u in merged], **({"fragments":fragments} if fragments else {})}


def with_semantic_page(page, body, *, pending=False, graph=None):
    if not isinstance(page, dict) or page.get("semantic") or not page.get("regions") or not page.get("blocks"):
        return page
    try:
        return {**page, "semantic": graph or legacy_graph(page, body, pending=pending)}
    except (KeyError, TypeError, ValueError, AttributeError):
        # Older malformed or unsupported saved protocol remains readable
        # through its pre-existing compatibility path.
        return page
