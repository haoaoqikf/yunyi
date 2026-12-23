"""Compile model-authored page geometry over already-validated answer content.

The model supplies a bounded declaration, never content offsets, executable
properties or data. Both stream and persisted answers use this compiler.
"""
import json
import re
from typing import Annotated, Any

from pydantic import WithJsonSchema

from .replies import LITERAL_REQUEST
from .text_style import TEXT_STYLE_FIELDS, TEXT_STYLE_GUIDANCE, text_style

MAX_SECTIONS = 16
MAX_REGIONS = 24
_VISUAL_SURFACES = ("open", "light", "card")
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
    '布局默认由意图而非输出格式决定：正文只要包含表格、图、图片、时间线、交互控件或 HTML，就以整页画布组织主次与阅读关系；'
    '已有可视化交付入口时优先用原生结构化节点（table、image、html 等），用 v 引用；不为排版额外发起模型调用或搜索。'
    '普通 Markdown 中已有表格或已登记图片时也要在对应 t 章节组织解释，避免把所有纯文字集中在图表上下方。'
    '紧凑单个证据有相关正文时优先考虑 main；宽表或密集图可在独立区域，空余空间不要机械拉伸组件。相同正文和图仅引用一次，不抄数据。'
    '可随同一计划给 presentation，按 t0/t1 等区块赋义，例如 '
    '"presentation":{"t0":{"role":"title","size":"xl","emphasis":"strong"},"t1":{"surface":"card","tone":"negative"},"t2":{"surface":"light"} }。'
    + TEXT_STYLE_GUIDANCE +
    '只标记原有文字，不要复制图表数据。'
    'open 用于连续阅读，light 用于辅助信息，card 用于独立主题或有对应证据的完整章节。'
    'tone 只强调短指标、正文中已有的 **重点** 或章节 takeaway，按文字语义选择；'
    '按实际意义选色而非看数字正负，仍用文字说清变化。不要为配色重复数字、添加无来源判断或指定颜色/CSS。'
    '报告图位已绑定的章节，可只声明 t0 和各章节；不用重复引用已绑定的图。'
    '用户明说保留原文或纯文本时顺读；只禁图仍可组织文字。不要为了布局增加工具调用。'
)

# Lenient input type keeps a bad optional plan from causing a model retry.
_PLAN_SCHEMA = {"type": ["object", "null"], "properties": {"regions": {"type": "array", "maxItems": MAX_REGIONS,
    "items": {"type": "object", "properties": {
        "kind": {"enum": sorted(_RELATIONS)},
        "items": {"type": "array", "maxItems": MAX_SECTIONS, "items": {"type": "string"}},
        "share": {"type": "integer", "minimum": 4, "maximum": 8},
        "tall": {"type": "boolean"},
    }, "required": ["kind", "items"]}},
    "presentation": {"type": "object", "maxProperties": MAX_SECTIONS + 1, "additionalProperties": {
        "type": "object", "properties": {**TEXT_STYLE_FIELDS, "surface": {"enum": list(_VISUAL_SURFACES)}}}},
    }, "required": ["regions"]}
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
    if node.get("type") == "table":
        columns, rows = node.get("columns", ()), node.get("rows", ())
        # A bounded estimate is only for semantic pairing; exact geometry
        # belongs to the frontend and uses visible cell widths.
        widths = [max([len(str(column)), *(len(str(row[i])) for row in rows if i < len(row))])
                  for i, column in enumerate(columns)]
        return bool(widths and sum(max(5,min(width,24)) for width in widths) <= 46)
    if node.get("type") in {"image", "html"}:
        return node.get("size") != "full"
    return node.get("type") in {"metric", "timeline", "progress", "icon", "tag"}


def figure_placements(body, parts):
    """Recognize only an existing current-answer visual, never fenced examples."""
    titles = {
        part["title"] for part in parts
        if part.get("type") == "panel" and part.get("title")
        and isinstance(part.get("layout"), dict) and part["layout"].get("type")
    }
    if not titles or "<!-- yunyi-figures:" not in body:
        return
    fence = ""
    count = 0
    for line in body.splitlines():
        if match := re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", line):
            marker, tail = match.groups()
            if not fence:
                fence = marker
            elif marker[0] == fence[0] and len(marker) >= len(fence) and not tail.strip():
                fence = ""
            continue
        if fence:
            continue
        line = line.strip()
        prefix = "<!-- yunyi-figures:"
        if len(line) > 2048 or not line.startswith(prefix) or not line.endswith("-->"):
            continue
        try:
            descriptor = json.loads(line[len(prefix):-3])
        except (ValueError, RecursionError):
            continue
        names = descriptor.get("figures") if isinstance(descriptor, dict) else descriptor
        if (isinstance(names, list) and 1 <= len(names) <= 3
                and all(isinstance(name, str) and 1 <= len(name.strip()) <= 80 for name in names)):
            count += 1
            if any(name.strip() in titles for name in names):
                yield {**(descriptor if isinstance(descriptor, dict) else {}), "figures": [name.strip() for name in names]}
            if count >= 16:
                break


def _document_regions(body, text, parts, visuals):
    """Bind explicit anchors before using delivery offsets (often all at EOF)."""
    refs = {index: ref for ref, index in visuals.items() if index is not None}
    titles = [part.get("title") for part in parts]
    unique = {name: refs[i] for i, name in enumerate(titles) if titles.count(name) == 1}
    claimed = set()
    regions = []
    for ref, start, end, independent, _ in text:
        items = [ref]
        for anchor in figure_placements(body[start:end], parts):
            for name in anchor["figures"]:
                visual = unique.get(name)
                if visual and visual not in claimed:
                    items.append(visual)
                    claimed.add(visual)
        regions.append({"kind": "chapter" if independent else "flow", "items": items, "source": "fallback"})
    # A verified position inside a chapter is stronger than an inferred title.
    # A boundary at the beginning of the next heading belongs to the preceding text.
    for i, (_, start, end, *_) in enumerate(text):
        for index, ref in refs.items():
            after = parts[index].get("after", len(body))
            if ref not in claimed and start < after <= end and after < len(body):
                regions[i]["items"].append(ref)
                claimed.add(ref)
    # Unlocated visuals keep their delivery order and do not become evidence
    # for the last chapter merely because they arrived at the end of the wire.
    for ref in refs.values():
        if ref not in claimed:
            regions.append({"kind": "flow", "items": [ref], "source": "fallback"})
    return regions


def _presentation(authored, by_ref, body):
    raw = authored.get("presentation") if authored else None
    if not isinstance(raw, dict) or len(raw) > MAX_SECTIONS + 1:
        return {}
    result = {}
    # Keys are content references only. Presentation mistakes never invalidate
    # an otherwise usable layout and never introduce new text or a retry.
    for ref, choice in raw.items():
        if ref not in by_ref or not isinstance(choice, dict):
            continue
        start, end, _ = by_ref[ref]
        role, surface = choice.get("role"), choice.get("surface")
        clean = re.sub(r"<!-- yunyi-[^\n]*?-->", "", body[start:end]).strip()
        line, _, remainder = clean.partition("\n")
        heading = _HEAD.match(line)
        if heading and role in ("title", "subtitle"):
            # Style the existing chapter heading, preserving its Markdown level.
            clean = re.sub(r"^#{1,6}[ \t]+", "", line)
        elif heading and role in ("metric", "key_number", "caption", "source", "body"):
            clean = remainder.strip()
        plain = bool(clean) and not re.match(r"^(?:#{1,6}\s|```|~~~|[|>]|[-*+]\s|\d+[.)]\s)", clean)
        # Paragraph overrides require one standalone short block. Heading
        # overrides can target the heading alone within a whole chapter.
        style = text_style(clean, choice, compact=plain and len(clean.splitlines()) == 1 and len(clean) <= 96)
        if not plain or (role in ("caption", "source") and (len(clean) > (160 if role == "caption" else 240)
                          or re.search(r"\n[ \t]*\n", clean))):
            style.pop("role", None)
        if surface in _VISUAL_SURFACES:
            style["surface"] = surface
        if style:
            result[ref] = style
    return result


def compile_answer_page(question, body, parts, *, pending=False, expected=()):
    """Return clean content and a normalized plan, or no plan for direct reading."""
    if LITERAL_REQUEST.search(question):
        return body, parts, None
    body, parts, authored, had_marker = _extract(body, parts, pending)
    if _PLAIN.search(question):
        return body, parts, None
    # Registered positions bind visuals to their surrounding text even when all
    # delivery offsets point at the end of the reply.
    registered = body.startswith("<!-- yunyi-report -->") or "<!-- yunyi-figures:" in body
    expected = expected if pending and isinstance(expected, (list, tuple)) else ()
    text = _sections(body, pending)
    by_ref = {ref: (start, end, card) for ref, start, end, card, _ in text}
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
    # A bound document already carries precise placements, group narration and
    # scale relationships. Keep them even for a single section and while streaming.
    inline = any(ref != "t0" and start < part.get("after", len(body)) <= end
                 for ref, start, end, *_ in text for part in parts)
    has_layout = any(r["kind"] != "flow" for r in fallback)
    document = not regions and (registered or inline or bool(parts and not has_layout))
    # A plan naming independent section cards may leave their in-text visuals
    # implicit. Resolve these cards as whole chapters, never as bare headings.
    section_cards = registered and bool(parts and regions) and all(
        r["kind"] == "cards" and all(ref.startswith("t") for ref in r["items"])
        or r["kind"] == "flow" and r["items"] == ["t0"] for r in regions
    ) and any(r["kind"] == "cards" for r in regions)
    if document or section_cards:
        document = True
        fallback = _document_regions(body, text, parts, visuals)
        if section_cards:
            for region in fallback:
                if region["items"][0] in used or region["items"][0] == "t0" and by_ref["t0"][1] <= 180:
                    region["source"] = "model"
            regions = []
    elif not regions and (pending or not has_layout):
        return body, parts, None
    if not regions and not fallback:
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
    authored_regions = any(region["source"] == "model" for region in plan)
    repaired = broken or any(region["source"] == "fallback" for region in plan)
    presentation = _presentation(authored, by_ref, body)
    # Pages opt in explicitly; a plain single paragraph still uses the standard reading surface.
    opening = by_ref.get("t0")
    if opening and "role" not in presentation.get("t0", {}) and parts:
        start, end, _ = opening
        clean = re.sub(r"<!-- yunyi-[^\n]*?-->", "", body[start:end]).strip()
        lead = re.split(r"\r?\n[ \t]*\r?\n", clean, maxsplit=1)[0]
        if (0 < len(lead) <= 72 and len(lead.splitlines()) == 1
                and not re.match(r"^(?:[#>*|]|[-+] |[0-9]+[.)] |```|~~~|\[|(?:来源|数据来源)[：:])", lead)):
            presentation.setdefault("t0", {})["role"] = "headline"
    source = "mixed" if authored_regions and repaired else "model" if authored_regions else "fallback"
    return body, parts, {"source": source, "reason": "invalid" if broken else "missing" if missing_page else "coverage" if source == "mixed" else "none",
                         "regions": plan, "blocks": blocks, **({"document": True} if document else {}),
                         **({"presentation": presentation} if presentation else {})}
