"""Compile model-authored page geometry over already-validated answer content.

The model supplies a bounded declaration, never content offsets, executable
properties or data. Both stream and persisted answers use this compiler.
"""
import json
import re
from typing import Annotated, Any

from pydantic import WithJsonSchema

from .replies import LITERAL_REQUEST

MAX_SECTIONS = 16
MAX_REGIONS = 24
MARK = "<!-- yunyi-page:"
_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
_HEAD = re.compile(r"^ {0,3}(#{1,6})[ \t]+\S")
_RELATIONS = {"flow", "cards", "main", "group"}
_PLAIN = re.compile(r"只(?:给|用|要)(?:文本|纯(?:文字|文本))|不要排版|保留原(?:文)?格式|保持原(?:样|(?:文)?格式)|只(?:给|用)Markdown|(?:全文|整篇)(?:连续|顺序)阅读", re.I)
_SOURCE = re.compile(r"^(?:来源|参考资料|参考文献|数据来源|附录)(?:[ ：:]|$)")
_READING = re.compile(r"推导过程|证明过程|连续论证|^[ \t]*(?:接着|继而|上一步|由上[文式]|沿用上一)", re.M)
ANSWER_PAGE_GUIDANCE = (
    '\n整页交付：简单释义、短翻译直接回答；复杂回答（包括多个独立文字主题）在本轮首个短结论后、其余内容前，'
    '独立一行发 <!-- yunyi-page: {"regions":[{"kind":"flow","items":["t0"]},{"kind":"cards","items":["t1","t2"]}]} -->。'
    't0 是开场，t1 起按随后 ## 同级完整章节的顺序；没有开场可省 t0，连续正文或代码用 flow。'
    '专用图形输出使用 v1 引用唯一图、表或面板；图组可用 v1、v2 指已交付的顺序；通用工具也能用 v:完整标题，标题自身的 # 写成 ##，重名可加 #2 区分第几次。flow 通栏顺读，cards 同级按顺序换行，'
    'main 首项和一到两个辅助（首项相对宽度 share=4..8；两个辅助需要纵向排列可设 tall=true），group 共同阅读一组（同一边界）。同级可超过三节；'
    '紧凑单图有相关正文时可用 main 将图和一个或两个章节并排。相同正文和图仅引用一次，不抄数据。'
    '用户明说保留原文或纯文本时顺读；只禁图仍可组织文字。不要为了布局增加工具调用。'
)

# Lenient input type keeps a bad optional plan from causing a model retry.
_PLAN_SCHEMA = {"type": ["object", "null"], "properties": {"regions": {"type": "array", "maxItems": MAX_REGIONS,
    "items": {"type": "object", "properties": {
        "kind": {"enum": sorted(_RELATIONS)},
        "items": {"type": "array", "maxItems": MAX_SECTIONS, "items": {"type": "string"}},
        "share": {"type": "integer", "minimum": 4, "maximum": 8},
        "tall": {"type": "boolean"},
    }, "required": ["kind", "items"]}}}, "required": ["regions"]}
AnswerPageInput = Annotated[Any, WithJsonSchema(_PLAN_SCHEMA)]


def independent_topic_request(text):
    """Only choose a tool-free text delivery when independent inputs are explicit."""
    return (not _PLAIN.search(text) and not LITERAL_REQUEST.search(text)
            and bool(re.search(r"分析|解读|评价|比较|对比|总结|研究", text))
            and bool(re.search(r"各自|分别(?!为|是)|每个|每项|(?:四|五|六|七|八|九|十|[4-9])(?:个|项|家|种).{0,12}(?:方面|主题|实验|工作室|工程|观察点|方案)", text))
            and not re.search(r"保存成|修改文件|写入|打开文件|读取文件|运行命令|执行命令|发送|提醒|后续跟踪|做成网页|生成网页|创建任务", text))


def join_page_declaration(value, body, parts):
    """Carry the same declarative syntax through structured visual tools."""
    if not isinstance(value, dict) or not isinstance(value.get("regions"), list):
        return body, parts
    marker = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if len(marker) > 4096:
        return body, parts
    lead = MARK + " " + marker.replace("<", r"\u003c").replace(">", r"\u003e") + " -->\n\n"
    return lead + body, [{**part, "after": part.get("after", len(body)) + len(lead)} for part in parts]


def _lines(body):
    fence, offset = "", 0
    for line in body.splitlines(keepends=True):
        match = _FENCE.match(line.rstrip("\r\n"))
        if match:
            delimiter, suffix = match.groups()
            if not fence:
                fence = delimiter
            elif not suffix.strip() and delimiter[0] == fence[0] and len(delimiter) >= len(fence):
                fence = ""
            yield offset, line, False
        else:
            yield offset, line, not fence
        offset += len(line)


def _extract(body, parts, pending):
    if MARK not in body and not (pending and "<!--" in body):
        return body, parts, None, False
    ranges, declaration = [], None
    for at, line, open_line in _lines(body):
        candidate = line.strip()
        partial = pending and at + len(line) == len(body) and len(candidate) >= 4 and MARK.startswith(candidate)
        if not open_line or not (candidate.startswith(MARK) or partial):
            continue
        stop = at + len(line)
        # An isolated control line owns its following Markdown separator.
        separator = re.match(r"[ \t]*\r?\n", body[stop:])
        ranges.append((at, stop + (separator.end() if separator else 0)))
        if declaration is None and candidate.endswith("-->") and len(candidate) <= 4140:
            try:
                parsed = json.loads(candidate[len(MARK):-3].strip())
            except (ValueError, RecursionError):
                continue
            if isinstance(parsed, dict):
                declaration = parsed
    if not ranges:
        return body, parts, None, False
    def position(at):
        return at - sum(max(0, min(at, end) - start) for start, end in ranges if start < at)
    pieces, cursor = [], 0
    for start, end in ranges:
        pieces.append(body[cursor:start])
        cursor = end
    pieces.append(body[cursor:])
    return "".join(pieces), [{**part, "after": position(part.get("after", len(body)))} for part in parts], declaration, True


def _sections(body, pending):
    head = [(start, len(m[1]), line.strip().lstrip("#").strip()) for start, line, open_line in _lines(body)
            if open_line and (m := _HEAD.match(line))]
    unsafe = re.search(r"^ {0,3}\[[^\]\n]+\]:", body, re.M)
    if unsafe:
        return [("t0", 0, len(body), False, "")]
    levels = [level for _, level, _ in head if 2 <= level <= 3]
    # A single H2 followed by several H3 is one continuous chapter unless
    # the model declares a different heading structure through separate H2s.
    if not levels:
        return [("t0", 0, len(body), False, "")]
    level = min(levels)
    headings = [(at, title) for at, depth, title in head if depth == level]
    if len(headings) > MAX_SECTIONS:
        return [("t0", 0, len(body), False, "")]
    starts = [(0, ""), *headings]
    return [
        (f"t{i}", start, end, bool(i and independent), title)
        for i, (start, title) in enumerate(starts)
        for end in (starts[i + 1][0] if i + 1 < len(starts) else len(body),)
        for prose in (body[start:end].strip(),)
        for independent in (not (pending and end == len(body)) and not _SOURCE.match(title)
                             and not re.search(r"^[ \t]*(?:`{3,}|~{3,}|\||>)", prose, re.M)
                             and not _READING.search(prose),)
        if prose
    ]


def _visual_refs(parts, expected):
    counts, out = {}, {}
    for i, part in enumerate(parts):
        title = part.get("title", "")
        counts[title] = counts.get(title, 0) + 1
        ref = f"v:{title.replace('#', '##')}" + (f"#{counts[title]}" if counts[title] > 1 else "")
        out[ref] = i
    for title in expected[:MAX_SECTIONS]:
        out.setdefault(f"v:{title.replace('#', '##')}", None)
    return out


def _compact(part):
    node = part.get("layout", {})
    if node.get("type") == "diagram":
        return node.get("kind") == "flow" and node.get("direction") != "right" and node.get("flowLanes", 1) <= 2 and len(node.get("nodes", ())) <= 12
    if node.get("type") == "chart":
        return node.get("kind") in {"line", "bar", "area", "pie", "ring", "scatter"} and len(node.get("categories", ())) <= 14 and len(node.get("series", ())) <= 3
    return False


def compile_answer_page(question, body, parts, *, pending=False, expected=()):
    """Return clean content and a normalized plan, or no plan for direct reading."""
    if LITERAL_REQUEST.search(question):
        return body, parts, None
    body, parts, authored, had_marker = _extract(body, parts, pending)
    if _PLAIN.search(question):
        return body, parts, None
    # Existing unambiguous chart groups retain their own registered graph
    # relations unless the model actually declares a page over them.
    registered = body.startswith("<!-- yunyi-report -->") or "<!-- yunyi-figures:" in body
    expected = expected if pending and isinstance(expected, (list, tuple)) else ()
    text = _sections(body, pending)
    by_ref = {ref: (start, end, card) for ref, start, end, card, _ in text}
    if not authored and registered and sum(card for _, _, card in by_ref.values()) < 4:
        return body, parts, None
    visuals = _visual_refs(parts, expected)
    known = set(by_ref) | set(visuals)
    compact = {key for key, index in visuals.items() if index is not None and _compact(parts[index])}
    missing_page = not had_marker
    broken = False
    regions, used = [], set()
    text_rank = -1
    raw = authored.get("regions") if authored else None
    if raw is not None:
        if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_REGIONS:
            broken = True
            raw = []
        for spec in raw:
            kind = spec.get("kind") if isinstance(spec, dict) else None
            items = spec.get("items") if isinstance(spec, dict) else None
            if not isinstance(kind, str) or kind not in _RELATIONS or not isinstance(items, list) or not 1 <= len(items) <= MAX_SECTIONS:
                broken = True
                continue
            if not all(isinstance(ref, str) for ref in items):
                broken = True
                continue
            ordinal = {f"v{index + 1}": ref for ref, index in visuals.items() if index is not None}
            items = [ordinal.get(ref, ref) for ref in items]
            if not all(ref in known or pending and re.fullmatch(r"t(?:[1-9]|1[0-6])|v[1-6]|v:[^\r\n]{1,85}", ref) for ref in items):
                broken = True
                continue
            if len(items) + len(used) > MAX_REGIONS or len(items) != len(set(items)) or any(ref in used for ref in items):
                broken = True
                continue
            ranks = [int(ref[1:]) for ref in items if ref.startswith("t")]
            if ranks and (ranks[0] <= text_rank or ranks != list(range(ranks[0], ranks[-1] + 1))):
                broken = True
                continue
            share = spec.get("share", 6)
            tall = spec.get("tall", False)
            if (type(share) is not int or not 4 <= share <= 8 or type(tall) is not bool
                    or kind == "main" and not 2 <= len(items) <= 3
                    or tall and kind != "main"):
                broken = True
                continue
            # Pending content has a stable declaration, but never render an
            # incomplete text section in a card while its own boundary can grow.
            region = {"kind": kind, "items": items, "source": "model"}
            if kind == "main":
                region.update(share=share, tall=tall)
            regions.append(region)
            used.update(items)
            if ranks:
                text_rank = ranks[-1]
    elif had_marker:
        broken = True

    remaining = []
    for ref, start, *_ in text:
        if ref not in used:
            remaining.append((start, 1, ref))
    for ref, index in visuals.items():
        if ref not in used and index is not None:
            remaining.append((parts[index].get("after", len(body)), 0, ref))
    ordered = [ref for _, _, ref in sorted(remaining)]
    fallback = []
    i = 0
    while i < len(ordered):
        ref = ordered[i]
        if ref in compact and i + 1 < len(ordered) and by_ref.get(ordered[i+1], (0, 0, False))[2]:
            fallback.append({"kind": "main", "items": [ref, ordered[i+1]], "share": 5, "tall": False, "source": "fallback"})
            i += 2
        elif ref in by_ref and by_ref[ref][2]:
            j = i + 1
            while (j < len(ordered) and ordered[j] in by_ref and by_ref[ordered[j]][2]
                   and int(ordered[j][1:]) == int(ordered[j - 1][1:]) + 1):
                j += 1
            fallback.append({"kind": "cards" if j - i > 1 else "flow", "items": ordered[i:j], "source": "fallback"})
            i = j
        else:
            fallback.append({"kind": "flow", "items": [ref], "source": "fallback"})
            i += 1
    if not regions and (pending or not any(e["kind"] != "flow" for e in fallback)):
        return body, parts, None
    # A short preface is structurally a full-width introduction. Its
    # mandatory placement is implicit when every substantive block is authored.
    # This is not a repair of model geometry and should not count as one.
    if regions and fallback and fallback[0]["items"] == ["t0"]:
        start,end,_ = by_ref["t0"]
        opening = re.sub(r"<!-- yunyi-(?:report|figures):[\s\S]*?-->", "", body[start:end]).strip()
        if len(opening) <= 180 and any(
            item != "t0" for region in regions for item in region["items"]
        ):
            fallback[0]["source"] = "model"
    # Unclaimed opening/early text must not be appended after later headings.
    # Merge gaps before the next authoritative region, without moving its refs.
    def rank(region):
        vals = [by_ref[ref][0] for ref in region["items"] if ref in by_ref]
        vals.extend(parts[visuals[ref]].get("after", len(body)) for ref in region["items"] if ref in visuals and visuals[ref] is not None)
        return min(vals, default=len(body))
    plan = []
    for region in regions:
        while fallback and rank(fallback[0]) < rank(region):
            plan.append(fallback.pop(0))
        plan.append(region)
    plan.extend(fallback)
    blocks = {}
    for ref, (start, end, card) in by_ref.items():
        blocks[ref] = {"start": start, "end": end, "ready": not pending or end < len(body) or ref == "t0"}
    blocks.update({ref: {"index": index} for ref, index in visuals.items() if index is not None})
    source = "mixed" if regions and (broken or any(e["source"] == "fallback" for e in plan)) else "model" if regions else "fallback"
    return body, parts, {"source": source, "reason": "invalid" if broken else "missing" if missing_page else "coverage" if source == "mixed" else "none",
                         "regions": plan, "blocks": blocks}
