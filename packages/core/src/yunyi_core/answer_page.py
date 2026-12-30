"""Compile model-authored page geometry over already-validated answer content.

The model supplies a bounded declaration, never content offsets, executable
properties or data. Both stream and persisted answers use this compiler.
"""
import json
import re
from typing import Annotated, Any

from pydantic import WithJsonSchema

from .replies import LITERAL_REQUEST
from .semantic_page import SEMANTIC_INPUT, model_graph, compat_regions, with_semantic_page
from .text_style import TEXT_STYLE_FIELDS, TEXT_STYLE_GUIDANCE, text_style

MAX_SECTIONS = 16
MAX_REGIONS = 24
_VISUAL_SURFACES = ("open", "light", "card")
MARK = "<!-- yunyi-page:"
_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
_HEAD = re.compile(r"^ {0,3}(#{1,6})[ \t]+\S")
_BOLD_HEAD = re.compile(r"^ {0,3}\*\*([^*\r\n]{2,80})\*\*[ \t]*$")
_BOLD_LABEL = re.compile(r"^ {0,3}\*\*([^*\r\n]{2,40})\*\*[ \t]*[：:]")
_NUMBERED_HEAD = re.compile(r"^(?:[一二三四五六七八九十]+[、.．]|[0-9]{1,2}[、.．)]|[（(][一二三四五六七八九十0-9]+[）)])")
_RELATIONS = {"flow", "cards", "main", "group"}
_PLAIN = re.compile(r"只(?:给|用|要)(?:文本|纯(?:文字|文本))|不要排版|保留原(?:文)?格式|保持原(?:样|(?:文)?格式)|只(?:给|用)Markdown|(?:全文|整篇)(?:连续|顺序)阅读", re.I)
_SOURCE = re.compile(r"^(?:来源|参考资料|参考文献|数据来源|附录|Sources?|References?)(?:\*\*)?(?:[\s：:]|$)", re.I)


def _source_line(value):
    return bool(_SOURCE.match(re.sub(r"^#{1,6}\s+", "", value.lstrip()).removeprefix("**")))


_READING = re.compile(r"推导过程|证明过程|连续论证|^[ \t]*(?:接着|继而|上一步|由上[文式]|沿用上一)", re.M)
ANSWER_PAGE_GUIDANCE = (
    '\n整页交付：简单释义、短翻译直接回答。复杂回答优先生成跨端语义计划，在短结论后、余下内容前单独一行：'
    '<!-- yunyi-page: {"semantic":{"version":1,"units":[{"id":"overview","items":["t0"],"importance":"primary","role":"reading"},{"id":"trend","items":["v1","t1"],"importance":"primary"},{"id":"driver","items":["t2"],"importance":"secondary"}],"relations":[{"type":"evidence","source":"trend","target":"overview"}],"readingOrder":["overview","trend","driver"]}} -->。'
    't0 为开场，t1 起对应 ## 同级章节；v1 等照图表顺序，v:完整标题亦可引用真实面板。units 的 items 引用实际内容，每个引用恰好一次，id 唯一稳定，readingOrder 覆盖全部单元且保持文字章节顺序。'
    '语义关系 sequence（递进）、comparison（对比）、explanation（解释）、evidence（证据）、composition（整体局部）、independent（独立）。importance 取 primary、secondary、detail；'
    'role 默认 content，连续阅读用 reading，独立章节组的短标题可用 heading。关系描述逻辑，不指定列数、左右、宽度或像素。'
    '先拆分语义再生成内容：多种独立类别各用一个同级 ## 完整小节，避免一个巨大的项目列表；同一图表及其短解释可放一单元，长分析拆为独立且关联的单元。'
    '有表格、图、图片、时间线、控件或 HTML 时必须组织语义单元。优先原生结构化组件；避免重复数据、添加无来源内容或为了排版再调用模型。'
    '可选 presentation 仍按 t0/t1 引用声明语义文字样式和表面，不指定 CSS。'
    '旧 regions 语法作为兼容输入，优先使用 semantic；专用可视化工具的 answer_page 参数同样传 semantic。'
    + TEXT_STYLE_GUIDANCE +
    '只标记原有文字，不要复制图表数据。'
    'open 用于连续阅读，light 用于辅助信息，card 用于独立主题或有对应证据的完整章节。'
    'tone 只强调短指标、正文中已有的 **重点** 或章节 takeaway，按文字语义选择；'
    '按实际意义选色而非看数字正负，仍用文字说清变化。不要为配色重复数字、添加无来源判断或指定颜色/CSS。'
    '报告图位已绑定的章节，可只声明 t0 和各章节；不用重复引用已绑定的图。'
    '用户明说保留原文或纯文本时顺读；只禁图仍可组织文字。不要为了布局增加工具调用。'
)


def page_guidance(small_window):
    # 预估与实际交付共用同一档提示，给历史证据、工具和正文留出空间。
    if small_window:
        return (
            '\n短答直接写。复杂回答在开场后单列 <!-- yunyi-page: {"regions":[{"kind":"cards","items":["t1","t2"]}]} -->。'
            't0 开场，t1 起按 ## 章节，v1 起按已交付图表顺序。flow 顺读，cards 同级，main 主辅，group 同组。'
            '图和说明一起排，内容高度失衡时顺读。保留指定格式，不为排版额外调用工具。'
        )
    return ANSWER_PAGE_GUIDANCE

# Lenient input type keeps a bad optional plan from causing a model retry.
_PLAN_SCHEMA = {"type": ["object", "null"], "properties": {"semantic": SEMANTIC_INPUT, "regions": {"type": "array", "maxItems": MAX_REGIONS,
    "items": {"type": "object", "properties": {
        "kind": {"enum": sorted(_RELATIONS)},
        "items": {"type": "array", "maxItems": MAX_SECTIONS, "items": {"type": "string"}},
        "share": {"type": "integer", "minimum": 4, "maximum": 8},
        "tall": {"type": "boolean"},
    }, "required": ["kind", "items"]}},
    "presentation": {"type": "object", "maxProperties": MAX_SECTIONS + 1, "additionalProperties": {
        "type": "object", "properties": {**TEXT_STYLE_FIELDS, "surface": {"enum": list(_VISUAL_SURFACES)}}}},
    }, "anyOf": [{"required": ["semantic"]}, {"required": ["regions"]}]}
AnswerPageInput = Annotated[Any, WithJsonSchema(_PLAN_SCHEMA)]


def independent_topic_request(text):
    """Only choose a tool-free text delivery when independent inputs are explicit."""
    return (not _PLAIN.search(text) and not LITERAL_REQUEST.search(text)
            and bool(re.search(r"分析|解读|评价|比较|对比|总结|研究", text))
            and bool(re.search(r"各自|分别(?!为|是)|每个|每项|(?:四|五|六|七|八|九|十|[4-9])(?:个|项|家|种).{0,12}(?:方面|主题|实验|工作室|工程|观察点|方案)", text))
            and not re.search(r"保存成|修改文件|写入|打开文件|读取文件|运行命令|执行命令|发送|提醒|后续跟踪|做成网页|生成网页|创建任务", text))


def join_page_declaration(value, body, parts):
    """Carry the same declarative syntax through structured visual tools."""
    if not isinstance(value, dict) or not isinstance(value.get("regions"), list) and not isinstance(value.get("semantic"), dict):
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


def _sections(body, pending, *, visual_fallback=False):
    lines = list(_lines(body))
    head = [(start, len(m[1]), line.strip().lstrip("#").strip()) for start, line, open_line in lines
            if open_line and (m := _HEAD.match(line))]
    unsafe = re.search(r"^ {0,3}\[[^\]\n]+\]:", body, re.M)
    if unsafe:
        return [("t0", 0, len(body), False, "")]
    levels = [level for _, level, _ in head if 2 <= level <= 3]
    # Retain declared Markdown IDs. In an undeclared visual answer, headings
    # frequently arrive as standalone bold numbered paragraphs instead of H2.
    if levels:
        level = min(levels)
        headings = [(at, title) for at, depth, title in head if depth == level]
    elif visual_fallback:
        # Bold paragraphs arrive either as standalone headings or as a labeled
        # lead-in paragraph ("**发布范围**：正文…"). Both mark a section when
        # they start a block and read as a short heading, not a sentence.
        def bold_heading(line):
            match = _BOLD_HEAD.match(line.rstrip("\r\n")) or _BOLD_LABEL.match(line.rstrip("\r\n"))
            if not match:
                return None
            label = match[1].strip()
            return label if (_NUMBERED_HEAD.match(label) or
                             len(label) <= 40 and not re.search(r"[。！？；!?;]", label)) else None
        headings = [(at, label) for at, line, open_line in lines
                    if open_line and (label := bold_heading(line)) is not None
                    and (at == 0 or re.search(r"\n[ \t]*\r?\n$", body[:at]))]
        if len(headings) < 2:
            headings = []
    else:
        headings = []
    if visual_fallback:
        # A final source paragraph is not the explanation of the visual. Do
        # not consume it when choosing a companion or when projecting EOF.
        sources = [(at, line.strip()) for at,line,open_line in lines
                   if open_line and _source_line(line.strip()) and
                   not any(position > at for position, _ in headings)]
        if sources and sources[0][0] > 0 and not any(at == sources[0][0] for at, _ in headings):
            headings = sorted({*headings, sources[0]}, key=lambda pair: pair[0])
    if not headings or len(headings) > MAX_SECTIONS:
        return [("t0", 0, len(body), False, "")]
    starts = [(0, ""), *headings]
    return [
        (f"t{i}", start, end, bool(i and independent), title)
        for i, (start, title) in enumerate(starts)
        for end in (starts[i + 1][0] if i + 1 < len(starts) else len(body),)
        for prose in (body[start:end].strip(),)
        for independent in (not (pending and end == len(body)) and not _source_line(title)
                             and not re.search(r"^[ \t]*(?:`{3,}|~{3,}|\||>)", prose, re.M)
                             and not _READING.search(prose),)
        if prose
    ]


def _declared_heading(body, start):
    """Only real Markdown headings declare a chapter range for inline binding."""
    return start > 0 and bool(_HEAD.match(body[start:].split("\n", 1)[0]))


def _terminal_visual(body, part):
    """Delivery at EOF (or just before references) is not an inline anchor."""
    after = part.get("after", len(body))
    remaining = body[after:].strip()
    return not remaining or bool(_source_line(remaining) and not any(_HEAD.match(line) and not _source_line(line) for line in remaining.splitlines()))


def _leading_visual(body, part):
    """A figure before substantive prose is also unlocated unless anchored."""
    before = body[:part.get("after", len(body))].strip()
    return (len(before) <= 180 and not _source_line(before)
            and not any(_HEAD.match(line) or _BOLD_HEAD.match(line) or _FENCE.match(line)
                        for line in before.splitlines()))


def visual_content(node):
    if not isinstance(node, dict):
        return False
    if "children" in node:
        return any(visual_content(child) for child in node["children"])
    return node.get("type") not in {None, "text", "divider"}


def _eligible_companion(body, ref, by_ref, pending):
    start, end, independent = by_ref[ref]
    value = body[start:end].strip()
    return (bool(value) and not (pending and end == len(body) and ref != "t0")
            and not _source_line(value) and not _READING.search(value)
            and not re.search(r"^[ \t]*(?:`{3,}|~{3,}|\||>)", value, re.M)
            and not re.search(r"^ {0,3}\[[^\]\n]+\]:", value, re.M)
            and (independent or ref == "t0"))


def _visual_height(node):
    kind = node.get("type")
    children = [child for child in node.get("children", ()) if visual_content(child)]
    if kind in {"group", "vstack"} and children:
        return sum(_visual_height(child) for child in children) + 32
    if kind == "timeline":
        return 90 + sum(72 + (20 if item.get("detail") else 0) for item in node.get("items", ()))
    if kind == "table":
        return 76 + min(12, len(node.get("rows", ()))) * 32
    if kind in {"diagram", "html"}:
        return 480
    if kind in {"chart", "image"}:
        return 400
    return 120


def _whole_page_fallback(body, ordered, by_ref, compact, visuals, pending, parts):
    """Compose unbound visual evidence globally without changing content.

    Only an unanchored boundary delivery is promoted: it is evidence for
    the answer as a whole, not an asserted source for an unrelated chapter.
    Text order and visual order remain stable; an opening or a source remains
    an independent reading region. Genuine inline/explicit anchors use their
    dedicated document compiler.
    """
    text = [ref for ref in ordered if ref in by_ref]
    figures = [ref for ref in ordered if ref in visuals]
    if not figures:
        return None
    companion = None
    if figures[0] in compact:
        candidates = [ref for ref in text if _eligible_companion(body, ref, by_ref, pending)]
        if candidates:
            # Prefer a substantive complete section after a brief lead;
            # otherwise pair the complete continuous prose with the evidence.
            companion = next((ref for ref in candidates
                              if by_ref[ref][1] - by_ref[ref][0] >= 180), None)
            if companion is None:
                companion = next((ref for ref in candidates if ref != "t0"), None)
            if companion is None and by_ref[candidates[0]][1] - by_ref[candidates[0]][0] >= 72:
                companion = candidates[0]
    stacked = []
    if companion is not None:
        at = text.index(companion)
        # Several neighboring complete sections can share the support column
        # of tall evidence. Stop before a source, reading barrier, or overflow.
        def height(ref):
            start, end, _ = by_ref[ref]
            return 60 + ((end - start + 33) // 34) * 24
        visual_height = _visual_height(parts[visuals[figures[0]]].get("layout", {}))
        total = height(companion)
        if total < visual_height * .8:
            for following in text[at + 1:at + 3]:
                extra = height(following) + 16
                if (not _eligible_companion(body, following, by_ref, pending)
                        or not by_ref[following][2] or total + extra > visual_height * 1.4):
                    break
                stacked.append(following)
                total += extra
    result = []
    run = []
    def flush():
        if run:
            result.append({"kind": "cards" if len(run) > 1 else "flow",
                           "items": list(run), "source": "fallback"})
            run.clear()
    # Terminal source paragraphs belong after the evidence even if their
    # delivery offset equals a text-section boundary.
    notes = []
    for ref in reversed(text[1:]):
        start, end, _ = by_ref[ref]
        if not _source_line(body[start:end].strip()):
            break
        notes.insert(0, ref)
    for ref in text:
        start, end, independent = by_ref[ref]
        if ref in notes:
            continue
        if ref in stacked:
            continue
        if ref == companion:
            flush()
            first = figures.pop(0)
            result.append({"kind": "main", "items": [first, ref, *stacked] if stacked else [ref, first],
                           "share": 5 if stacked else 7, "tall": bool(stacked), "source": "fallback"})
        elif independent:
            run.append(ref)
        else:
            flush()
            result.append({"kind": "flow", "items": [ref], "source": "fallback"})
    flush()
    if figures:
        result.append({"kind": "cards" if len(figures) > 1 else "flow",
                       "items": figures, "source": "fallback"})
    result.extend({"kind": "flow", "items": [ref], "source": "fallback"} for ref in notes)
    return result


def _adjacent_regions(body, ordered, by_ref, compact, visuals, pending, parts):
    """Compose interior-delivered compact evidence with adjacent sections.

    A delivery offset inside unheaded prose records stream arrival, not an
    authored position. Pair each compact visual with the nearest unclaimed
    complete section (the containing one, else the next) and keep all remaining
    references in their original reading order.
    """
    sections = {ref for ref in by_ref
                if by_ref[ref][2] and _eligible_companion(body, ref, by_ref, pending)}
    opening = next((ref for ref in by_ref if ref == "t0"
                    and _eligible_companion(body, ref, by_ref, pending)
                    and by_ref[ref][1] - by_ref[ref][0] >= 72), None)
    claimed, paired = set(), {}

    for visual in ordered:
        if visual not in visuals or visual not in compact or visuals.get(visual) is None:
            continue
        after = parts[visuals[visual]].get("after", 0)
        candidates = [ref for ref in ordered if ref in sections and ref not in claimed]
        companion = next((ref for ref in candidates if by_ref[ref][0] <= after < by_ref[ref][1]), None)
        if companion is None:
            companion = next((ref for ref in candidates if by_ref[ref][0] >= after), None)
        if companion is None and opening and opening not in claimed:
            companion = opening
        if companion is None:
            continue
        claimed.add(companion)
        paired[companion] = visual

    result, run = [], []

    def flush():
        if run:
            result.append({"kind": "cards" if len(run) > 1 else "flow",
                           "items": list(run), "source": "fallback"})
            run.clear()

    emitted = set()
    for ref in ordered:
        if ref in emitted or ref in paired.values():
            continue
        if ref in paired:
            flush()
            visual = paired[ref]
            emitted.update((visual, ref))
            result.append({"kind": "main", "items": [visual, ref], "share": 5,
                           "tall": False, "source": "fallback"})
        elif ref in by_ref and by_ref[ref][2]:
            if run and int(ref[1:]) != int(run[-1][1:]) + 1:
                flush()
            run.append(ref)
        else:
            flush()
            result.append({"kind": "flow", "items": [ref], "source": "fallback"})
    flush()
    return result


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
    if node.get("type") in {"group", "vstack"}:
        children = [child for child in node.get("children", ()) if visual_content(child)]
        return bool(children) and all(_compact({"layout": child}) for child in children)
    return node.get("type") in {"metric", "timeline", "progress", "icon", "tag",
                                "slider", "number", "select", "toggle", "input",
                                "multi", "date", "range", "button"}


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


def _simple_bound_page(body, regions, by_ref, visuals, compact, parts, pending):
    """Resolve simple section-card plans into the normal spatial page.

    Preserve real authored geometry, comparative data scales and report
    layouts. A bare anchor establishes ownership, not a full-width mandate.
    Only a single compact visual is handled here; complex figure groups keep
    their verified document placements.
    """
    if pending or len(parts) != 1:
        return None
    anchors = list(figure_placements(body, parts))
    if len(anchors) != 1 or any(anchors[0].get(key) for key in
            ("tree", "placements", "skeleton", "annotations", "insights", "context")):
        return None
    if anchors[0].get("relation") not in (None, "sequence", "explain") or anchors[0].get("layout") not in (None, "reading", "wide", "lead"):
        return None
    owner = next((i for i, region in enumerate(regions)
                  if len(region["items"]) == 2 and region["items"][0] in by_ref
                  and region["items"][1] in compact), None)
    if owner is None:
        return None
    # A short single explanation with an intentionally placed note already
    # has a meaningful reading unit. The multi-section case is where leaving
    # a compact evidence card on its own row wastes the desktop.
    if not any(r["source"] == "model" for r in regions):
        independent = [ref for ref in by_ref if by_ref[ref][2] and _eligible_companion(body, ref, by_ref, pending)]
        if len(independent) < 2:
            return None
    heading, figure = regions[owner]["items"]
    start, end, _ = by_ref[heading]
    content = re.sub(r"<!-- yunyi-figures:[^\r\n]*-->", "", body[start:end]).strip()
    # A visual-only chapter may be followed by an independent explanation.
    # Keep its heading before the evidence; do not move the evidence past any
    # unrelated source or dependent reading section.
    lead = re.sub(r"^#{1,6}[^\n]*", "", content, count=1).strip()
    if len(lead) >= 180 and _eligible_companion(body, heading, by_ref, pending):
        return [*regions[:owner],
                {"kind":"main","items":[heading,figure],"share":7,"tall":False,"source":"fallback"},
                *regions[owner+1:]]
    follower = []
    for region in regions[owner+1:owner+4]:
        ref = region["items"][0]
        if len(region["items"]) != 1 or ref not in by_ref or not _eligible_companion(body, ref, by_ref, pending):
            break
        follower.append(ref)
    if not follower:
        if lead and _eligible_companion(body, heading, by_ref, pending):
            return [*regions[:owner],
                    {"kind":"main","items":[heading,figure],"share":7,"tall":False,"source":"fallback"},
                    *regions[owner+1:]]
        return None
    # Use the very same intrinsic-height composition strategy as unbound
    # evidence. All actual text references are retained, with the heading
    # immediately preceding its visual and its next independent sections.
    composed = _whole_page_fallback(body, [*follower, figure], by_ref, compact, visuals, pending, parts)
    if not composed or not any(region["kind"] == "main" for region in composed):
        return None
    return [*regions[:owner], {"kind":"flow","items":[heading],"source":regions[owner]["source"]},
            *composed, *regions[owner+1+len(follower):]]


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
    registered = (body.startswith("<!-- yunyi-report -->")
                  or (pending and "<!-- yunyi-figures:" in body)
                  or next(figure_placements(body, parts), None) is not None)
    expected = expected if pending and isinstance(expected, (list, tuple)) else ()
    visual_parts = any(visual_content(part.get("layout")) for part in parts)
    terminal = visual_parts and not registered and all(_terminal_visual(body, part) for part in parts)
    leading = visual_parts and not registered and all(_leading_visual(body, part) for part in parts)
    text = _sections(body, pending, visual_fallback=visual_parts and not authored)
    by_ref = {ref: (start, end, card) for ref, start, end, card, _ in text}
    # Delivery inside a declared Markdown chapter binds the visual to that
    # chapter. Ranges inferred from bold lead-ins are composition boundaries,
    # not authored placements, so stream arrival offsets never bind to them.
    inline = any(ref != "t0" and start < part.get("after", len(body)) <= end
                 and _declared_heading(body, start)
                 and not _terminal_visual(body, part) and not _leading_visual(body, part)
                 for ref, start, end, *_ in text for part in parts)
    # Unanchored visuals are unlocated even when streamed mid-answer: the
    # delivery offset records arrival, not an authored reading position.
    unbound = terminal or leading or (visual_parts and not registered and not pending and not inline)
    visuals = _visual_refs(parts, expected)
    known = set(by_ref) | set(visuals)
    compact = {key for key, index in visuals.items() if index is not None and _compact(parts[index])}
    missing_page = not had_marker
    broken = False
    regions, used = [], set()
    text_rank = -1
    graph = model_graph(authored.get("semantic"), {**{ref:{"start":start,"end":end} for ref,(start,end,_) in by_ref.items()},
                        **{ref:{"index":index} for ref,index in visuals.items() if index is not None}}, visuals, pending=pending) if authored else None
    raw = compat_regions(graph) if graph else authored.get("regions") if authored else None
    if authored and "semantic" in authored and graph is None:
        broken = True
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
                    or kind == "main" and not 2 <= len(items) <= (4 if tall else 3)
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

    # A valid syntax can still request a wholly linear page. In terminal
    # evidence answers, repair that default only when a readable companion
    # or a group of peers exists. Keep authored mixed layouts and explicit
    # reading boundaries; do not relabel a repaired plan as model-authored.
    if graph is None and unbound and not pending and regions and all(r["kind"] == "flow" for r in regions) and all(
        r["items"] == [ref] for r in regions for ref in r["items"]
    ):
        all_refs = [ref for ref, *_ in text] + list(visuals)
        trial = _whole_page_fallback(body, all_refs, by_ref, compact, visuals, pending, parts)
        if trial and any(r["kind"] != "flow" for r in trial):
            regions, used = [], set()
    if unbound and not regions and authored:
        text = _sections(body, pending, visual_fallback=True)
        by_ref = {ref: (start, end, card) for ref, start, end, card, _ in text}
    remaining = []
    for ref, start, *_ in text:
        if ref not in used:
            remaining.append((start, 1, ref))
    for ref, index in visuals.items():
        if ref not in used and index is not None:
            remaining.append((parts[index].get("after", len(body)), 0, ref))
    ordered = [ref for _, _, ref in sorted(remaining)]
    whole = _whole_page_fallback(body, ordered, by_ref, compact, visuals, pending, parts) if terminal and not regions else None
    fallback = _adjacent_regions(body, ordered, by_ref, compact, visuals, pending, parts)
    # A bound document already carries precise placements, group narration and
    # scale relationships. Keep them even for a single section and while streaming.
    if whole is None and leading and not regions and not any(r["kind"] != "flow" for r in fallback):
        whole = _whole_page_fallback(body, ordered, by_ref, compact, visuals, pending, parts)
    if whole is not None:
        fallback = whole
    has_layout = any(r["kind"] != "flow" for r in fallback)
    document = not regions and (registered or inline or bool(parts and not has_layout and not unbound))
    # A plan naming independent section cards may leave their in-text visuals
    # implicit. Resolve these cards as whole chapters, never as bare headings.
    section_cards = graph is None and registered and bool(parts and regions) and all(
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
        if simple := _simple_bound_page(body, fallback, by_ref, visuals, compact, parts, pending):
            document = False
            fallback = []
            for r in simple:
                r = {**r, "kind": "cards" if r["kind"] == "chapter" else r["kind"]}
                if (fallback and fallback[-1]["kind"] == r["kind"] == "cards"
                        and fallback[-1]["source"] == r["source"]
                        and len(fallback[-1]["items"]) + len(r["items"]) <= MAX_SECTIONS):
                    fallback[-1] = {**fallback[-1], "items": fallback[-1]["items"] + r["items"]}
                else:
                    fallback.append(r)
    elif not regions and not unbound and (pending or not has_layout):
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
    result = {"source": source, "reason": "invalid" if broken else "missing" if missing_page else "coverage" if source != "model" else "none",
                         "regions": plan, "blocks": blocks, **({"document": True} if document else {}),
                         **({"presentation": presentation} if presentation else {})}
    return body, parts, with_semantic_page(result, body, pending=pending, graph=graph)


def refresh_legacy_page(question, body, detail):
    """Read-time upgrade for old unanchored visual replies. Never persist or
    replace an authored plan, declared figure placement, or user adjustment."""
    page = detail.get("answer_page")
    parts = detail.get("components", ())
    if (page and not isinstance(page, dict) or not parts or detail.get("figure_layout_edits") or detail.get("figure_gallery")
            or detail.get("workspace_view") or "partial" in detail
            or page and (page.get("source") != "fallback" or not page.get("document"))
            or body.startswith("<!-- yunyi-report -->") or next(figure_placements(body, parts), None) is not None):
        return detail
    clean, projected, plan = compile_answer_page(question, body, parts)
    if clean == body and projected == parts and plan and not plan.get("document"):
        return {**detail, "answer_page": plan}
    return detail
