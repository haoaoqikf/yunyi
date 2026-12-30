"""按当前问题定位事项并组织历史证据。"""
import json
import re


from .errors import UserError
from .context_budget import estimate_tokens
from . import basic_memory
from .memory_context import history_filter
from .components import current_detail


_topic_transition = re.compile(
    r"(?:^|[，,。！？!?；;]\s*)(?:麻烦(?:你)?|请(?:你)?)?(?:我们|咱们)?(?:现在|接下来|再|先)?"
    r"(?:换(?:一?个|个新)?(?:话题|主题)|聊点别的|回到|说回|回过头来谈)"
)
_item_anaphora = re.compile(
    r"^(?:请问|那么|那)?它|[这那](?:个|项|次)(?=的?(?:进展|状态|负责人)|有|还|要|在|是|由|怎么|如何|[呢吗？?，,。]|$)"
    r"|^(?:那|请问)?(?:现在|目前|接下来|刚才)?(?:的)?(?:进展|状态|负责人|在等什么|为什么提醒|如何继续)"
    r"|(?:刚才|当时|之前|上次)(?:的决定|怎么定的|为什么决定)"
    r"|^(?:请)?(?:继续|接着)(?:呢|说|讲|上次)?[吧。！？?！]*$"
    r"|^(?:请问)?(?:评审|代码审查)(?:结束|完成|通过|结果|意见|进展)"
)


def _current_subject(question):
    # 用户可能先提到要离开的事项。只用转题之后的话确定本轮所属事项。
    return _topic_transition.split(question.strip())[-1]


def locate(db, question, focus, reference=None):
    subject = _current_subject(question)
    changed = subject != question.strip()
    question = subject
    if changed and not focus:
        return None, None
    if not focus and reference and _item_anaphora.search(question):
        focus = reference
    if focus:
        if db.execute("SELECT 1 FROM item WHERE id=?", (focus,)).fetchone():
            return focus, None
        raise UserError("所选事项不存在。")
    if _item_anaphora.search(question):
        row = db.execute(
            "SELECT item FROM message WHERE reply_to IS NOT NULL AND role='云仪' "
            "AND status='完成' ORDER BY id DESC LIMIT 1"
        ).fetchone()
        return (row["item"] if row else None), None
    return None, None


def _excerpt(text, limit, terms=()):
    if len(text) <= limit:
        return text
    # 旧消息常常只有中间一句相关。优先取覆盖最多查询词的原文窗口。
    width = limit - 2
    starts = {
        min(max(0, position - width // 3), len(text) - width)
        for term in terms
        if (position := text.find(term)) >= 0
    }
    if starts:
        def relevance(start):
            window = text[start:start + width]
            return sum(len(t) for t in terms if t in window), -start

        start = max(starts, key=relevance)
        return ("…" if start else "") + text[start:start + width] + (
            "…" if start + width < len(text) else ""
        )
    front = limit // 2
    return text[:front] + "…" + text[-(limit - front - 1):]


def _pair_outline(header, pairs, limit, terms):
    """按「左｜右」成对取舍：优先提问提到的值，其次首尾，再按顺序补足。"""
    full = "\n".join([header, *pairs])
    if len(full) <= limit:
        return full
    header = _excerpt(header, limit // 2, terms) + "（节选）"
    remaining = limit - len(header)
    wanted = set(terms)
    priority = sorted(range(len(pairs)), key=lambda i: (
        wanted.isdisjoint(pairs[i].split("｜")), i not in (0, len(pairs) - 1), i
    ))
    kept = []
    for index in priority:
        size = len(pairs[index]) + 1
        if size <= remaining:
            kept.append(index)
            remaining -= size
    return "\n".join([header, *(pairs[i] for i in sorted(kept))])


def _panel_outline(card, limit, terms):
    """摘录始终保留配对数据与匹配的问题词，不把图表摘要当成原始数据。"""
    layout = card["layout"]
    head = [_excerpt(card["title"], min(120, limit // 3), terms)]
    pairs = []
    textual = False

    def walk(node):
        nonlocal textual
        kind = node.get("type")
        if kind == "metric":
            value = node["value"]
            head.append(f'{node["label"]}：{value["expr"] if isinstance(value, dict) else value}')
        elif kind == "text":
            head.append(node["text"])
        elif kind == "table":
            textual = True
            head.append("｜".join(node["columns"]))
            pairs.extend("｜".join(row) for row in node["rows"])
        elif kind == "chart":
            x, y = node["x"], node.get("y") or {}
            label = "｜".join(f'{axis["label"]} ({axis["unit"]})' if axis.get("unit") else axis["label"]
                             for axis in (x, y) if axis.get("label"))
            head.append(label)
            for s in node["series"]:
                prefix = f'{s["label"]}｜' if len(node["series"]) > 1 else ""
                # Rows can be independently excerpted; keep each value's
                # series on the same line, rather than in a separate header.
                if "points" in s:
                    pairs.extend(f"{prefix}{point[0]}｜{point[1]}" for point in s["points"])
                elif isinstance(s.get("values"), list):
                    pairs.extend(f"{prefix}{label}｜{value if value is not None else '暂无数据'}"
                                 for label, value in zip(node.get("categories", []), s["values"]))
                elif isinstance(s.get("values"), dict):
                    head.append(f'{s["label"]}：按参数由表达式计算')
                elif "cells" in s:
                    pairs.extend(f'{prefix}{node["categories"][column]}｜{node["yCategories"][row]}｜{value}'
                                 for column, row, value in s["cells"])
                elif "boxes" in s:
                    head.append("类别｜下须｜Q1｜中位数｜Q3｜上须")
                    pairs.extend(prefix + "｜".join([category, *map(str, box)])
                                 for category, box in zip(node["categories"], s["boxes"]))
                elif "links" in s:
                    labels = node["graphNodes"]
                    pairs.extend(f"{prefix}{labels[src]}｜{labels[dest]}｜{weight}" for src, dest, weight in s["links"])
                elif "tree" in s:
                    def leaves(entries, parent=""):
                        for item in entries:
                            path = f'{parent}/{item["label"]}' if parent else item["label"]
                            if item.get("children"):
                                yield from leaves(item["children"], path)
                            else:
                                yield f'{prefix}{path}｜{item["value"]}'
                    pairs.extend(leaves(s["tree"]))
                elif "samples" in s:
                    pairs.extend(f"{prefix}{value}" for value in s["samples"])
        elif kind in ("timeline", "disclosure"):
            textual = True
            pairs.extend(item["label"] + ("｜" + item["detail"] if item.get("detail") else "")
                         for item in node["items"])
        elif kind == "diagram":
            labels = {item["id"]: item["label"] for item in node["nodes"]}
            pairs.extend(f'{labels[edge["from"]]}｜{edge.get("label", "")}｜{labels[edge["to"]]}'
                         for edge in node["edges"])
            if node["kind"] == "gantt":
                textual = True
                pairs.extend(f'{item["label"]}｜{item["start"]}｜{item["end"]}' for item in node["nodes"])
            if node["kind"] == "er":
                textual = True
                pairs.extend(f'{item["label"]}｜' + "、".join(field["name"] for field in item["attributes"])
                             for item in node["nodes"])
            if not node["edges"] and node["kind"] not in ("gantt", "er"):
                pairs.extend(labels.values())
        for child in node.get("children") or []:
            walk(child)

    walk(layout)
    if card.get("note"):
        head.append(card["note"])
    if textual and pairs:
        title = _excerpt("\n".join(head), limit // 3, terms)
        remaining = max(0, limit - len(title) - len(pairs))
        hits = sorted(((sum(term in line for term in terms), i) for i, line in enumerate(pairs)), reverse=True)
        focused = {i for count, i in hits[:2] if count}
        reserve = remaining // 2 if focused else 0
        base = (remaining - reserve) // len(pairs)
        lines = [_excerpt(line, base + (reserve // len(focused) if i in focused else 0), terms)
                 for i, line in enumerate(pairs)]
        return "\n".join([title, *filter(None, lines)])
    return _pair_outline("\n".join(head), pairs, limit, terms)


def _display_excerpt(detail, limit, terms):
    cards = current_detail(detail).get("components", [])
    count = len(cards)
    focus = detail.get("focus")
    suffix = (
        "界面焦点：" + focus["label"][:240]
        if isinstance(focus, dict) and isinstance(focus.get("label"), str)
        else ""
    )
    if not count:
        return suffix
    section_width = limit // count
    sections = [_panel_outline(card, section_width, terms) for card in cards]
    if suffix:
        sections.append(suffix)
    return "\n".join(sections)


def _change_sources(db, question, terms, where, args):
    # 比较原定与现行安排时，仅按整句相似度排序容易召回重复的追问。
    # 用带时间意图的分句确定主题，再查该主题最早与最近的用户原话。
    markers = r"最初|最早|起初|原先|原本|原来|原定|一开始|后来|改成|改为|变成|调整前|变更前|前后"
    clauses = [s for s in re.split(r"[：:，,。！？?；;]", question) if re.search(markers, s)]
    if not clauses:
        return []
    subject = re.sub(markers, " ", " ".join(clauses))
    focus = [t for t in terms if t in subject and t not in {"多少", "几个", "几分"}]
    if not focus:
        return []
    score = " + ".join("CASE WHEN instr(body,?)>0 THEN 1 ELSE 0 END" for _ in focus)
    return list(db.execute(
        f"""WITH scored AS (
            SELECT id, ({score}) AS relevance {where} AND role='用户' AND body<>?
        ), first_hit AS (
            SELECT id FROM scored WHERE relevance>0 ORDER BY relevance DESC,id LIMIT 1
        ), last_hit AS (
            SELECT id FROM scored WHERE relevance>0 ORDER BY relevance DESC,id DESC LIMIT 1
        )
        SELECT id,role,body,detail,reply_to FROM message
        WHERE id IN (SELECT id FROM first_hit UNION SELECT id FROM last_hit)""",
        (*focus, *args, question),
    ))


def _query_terms(question):
    words = re.findall(r"[A-Za-z0-9][A-Za-z0-9_.-]*|[\u4e00-\u9fff]{2,}", question)
    # 数字与完整标识符优先，中文连续词片按出现顺序选取，避免排序挤掉关键实体。
    terms = list(dict.fromkeys(w for w in words if w.isascii()))
    stopwords = {"之前", "当时", "那个", "这个", "什么", "怎么", "我们", "如何"}
    for word in words:
        if not word.isascii():
            terms.extend(word[i : i + 2] for i in range(len(word) - 1))
    terms = [t for t in dict.fromkeys(terms) if t not in stopwords]
    return terms if len(terms) <= 24 else terms[:12] + terms[-12:]


def _listed_sources(db, question, where, args):
    # 复合追问的几个事实可能分别来自不同轮。整句打分会让重复讨论的第一项挤掉后几项。
    # 只分析开头的提问，不把附上的数据表拆成检索意图。
    groups = []
    opening = question[:400]
    for sentence in re.split(r"[。！？!?\n]", opening):
        body = re.split(r"[：:]", sentence)[-1]
        if not ("、" in body or re.search(r"找回|回忆|复盘|分别|各自|回顾|原先|最初|之前", sentence)):
            continue
        clauses = re.split(r"[、，,；;]", body)
        if len(clauses) < 2:
            continue
        for clause in clauses:
            if re.fullmatch(r"\s*(?:请|并)?(?:分别|逐一|逐项)?(?:写出|列出|给出|说明|回答|解释)\s*", clause):
                continue
            terms = _query_terms(clause)
            if len(terms) >= 2 or (terms and terms[0].isascii()):
                groups.append(terms[:12])
        if len(groups) >= 2:
            break
        groups.clear()
    if len(groups) < 2:
        groups.clear()
    # 先说「回来继续某件事」、再提交新数据时，第一分句才是原任务的线索。
    # 混在全段中打分会被末尾的数值和通用操作词淹没。
    clauses = re.split(r"[。！？!?，,；;\n]", opening, maxsplit=1)
    if len(clauses) == 2 and re.search(r"之前|上次|刚才|早先|先前|此前|当时|原先|最初|回到|回来|接着|继续", opening):
        first = clauses[0].strip()
        if len(first) <= 80 and "、" not in first:
            first_terms = _query_terms(first)
            if first_terms and first_terms not in groups:
                groups.insert(0, first_terms[:12])
    groups = groups[:4]
    if not groups:
        return []
    # 共用一遍可见原文的扫描。每项取两份用户原话，按匹配度排序，同分优先首次记载。
    scores, lookups, values = [], [], []
    for i, terms in enumerate(groups):
        score = " + ".join("CASE WHEN instr(body,?)>0 THEN 1 ELSE 0 END" for _ in terms)
        scores.append(f"({score}) AS s{i}")
        lookups.append(f"SELECT id FROM (SELECT id FROM scored WHERE s{i}>0 ORDER BY s{i} DESC,id LIMIT 2)")
        values.extend(terms)
    return list(db.execute(
        f"""WITH scored AS MATERIALIZED (
            SELECT MIN(id) AS id,{','.join(scores)} {where} AND role='用户' AND body<>? GROUP BY body
        )
        SELECT id,role,body,detail,reply_to FROM message WHERE id IN ({" UNION ".join(lookups)})""",
        (*values, *args, question),
    ))


# 没有模型窗口信息时的历史额度，按估算 Token 计。
HISTORY_BUDGET = 24000


def authoritative_facts(db, item):
    """事项、提醒与启用偏好等权威状态；它们先于摘要和历史进入上下文。"""
    facts = []
    if item:
        row = db.execute("SELECT reason,state FROM item WHERE id=?", (item,)).fetchone()
        if row:
            facts.append({"事项": item, **dict(row)})
    return facts


def history_sources(db, item, mid, question, limit=HISTORY_BUDGET):
    """在 Token 额度内选取历史原文，命中证据与问答配对优先于无关的近期条目。"""
    terms = _query_terms(question)
    where, args = history_filter(db, item, mid)
    recent = list(
        db.execute("SELECT id,role,body,detail " + where + " ORDER BY id DESC LIMIT 8", args)
    )
    early = list(
        db.execute("SELECT id,role,body,detail " + where + " ORDER BY id LIMIT 2", args)
    )
    # 先检索问题中的标识及中文词片，再为近期原文留出固定额度。
    matched = []
    related = []
    if terms:
        # 用户可能只记得卡片的一个选项；标题、行值、图表明细与正文一起检索。
        score = " + ".join(
            "CASE WHEN instr(body,?)>0 OR instr(detail,?)>0 THEN 1 ELSE 0 END"
            for _ in terms
        )
        search_args = [arg for term in terms for arg in (term, term)]
        # 重复的提问会多次命中。检索时按提问正文去重，保留首次记录与其他相关问答。
        matched = list(
            db.execute(
                f"""WITH scores AS (
                    SELECT id, role, ({score}) AS rank,
                           CASE WHEN role='用户' THEN body ELSE id END AS signature
                    {where}
                ), hits AS (
                    SELECT MIN(id) AS id, MAX(rank) AS rank FROM scores
                    WHERE rank>0 GROUP BY role,signature
                    ORDER BY rank DESC,id DESC LIMIT 4
                )
                SELECT m.id,m.role,m.body,m.detail,m.reply_to FROM hits
                JOIN message m ON m.id=hits.id ORDER BY hits.rank DESC,m.id DESC""",
                (*search_args, *args),
            )
        )
        matched.extend(_change_sources(db, question, terms, where, args))
        matched.extend(_listed_sources(db, question, where, args))
        # 主题词常只出现在提问中，而具体决定只在紧随的回答里。双向补齐，并应用
        # 与主检索相同的事项、记忆和可见范围，防止配对绕过已纠正的偏好。
        if matched:
            pair_ids = list(dict.fromkeys(r["reply_to"] or r["id"] for r in matched))
            slots = ",".join("?" for _ in pair_ids)
            matched_ids = list(dict.fromkeys(r["id"] for r in matched))
            existing = ",".join("?" for _ in matched_ids)
            related = list(db.execute(
                "SELECT id,role,body,detail " + where
                + f" AND (id IN ({slots}) OR reply_to IN ({slots})) AND id NOT IN ({existing})"
                + " ORDER BY id DESC LIMIT ?",
                (*args, *pair_ids, *pair_ids, *matched_ids, len(pair_ids)),
            ))
    # 相关旧卡比无关的新卡优先。最终仍按时间顺序返回可定位的原文和有界摘录。
    rows = {r["id"]: r for r in matched + related + recent + early}
    latest_ids = {r["id"] for r in recent[:2]}
    evidence_ids = {r["id"] for r in matched + related}
    recent_ids = {r["id"] for r in recent}
    early_ids = {r["id"] for r in early}
    # 额度不足时先保留检索命中及其问答配对，再保留最近两轮与最早记录，
    # 最后才放无关的近期条目。逐条按 Token 计入，绝不整段挤掉命中的旧证据。
    tiers = (
        sorted(evidence_ids, key=lambda id: (rows[id]["role"] == "用户", id)),
        [id for id in latest_ids if id not in evidence_ids],
        sorted(id for id in early_ids if id not in evidence_ids and id not in latest_ids),
        sorted(id for id in recent_ids
               if id not in evidence_ids and id not in latest_ids and id not in early_ids),
    )
    display_budget = min(12000, limit // 2)
    sources = []
    used = 0
    overhead = 96  # 编号、角色与 JSON 字段的占位，按条计入以免叠加后越界
    for tier in tiers:
        for id in tier:
            row = rows[id]
            remaining = limit - used
            if remaining <= overhead:
                break
            body = _excerpt(row["body"], 1600 if id in latest_ids else 420, terms)
            if row["detail"] and display_budget >= 1200:
                display = _display_excerpt(
                    json.loads(row["detail"]), min(6000, display_budget), terms,
                )
                if display:
                    addition = ("\n" + display)[:display_budget]
                    body += addition
                    display_budget -= len(addition)
            cost = estimate_tokens(json.dumps(body, ensure_ascii=False)) + overhead
            if cost > remaining:
                # 放不下时只保留与问题相关的原句，仍然放不下才跳过这一条。
                body = _excerpt(row["body"], 200, terms)
                cost = estimate_tokens(json.dumps(body, ensure_ascii=False)) + overhead
                if cost > remaining:
                    continue
            source = {"id": id, "role": row["role"], "body": body}
            dependencies = json.loads(row["detail"] or "{}").get("memory_sources")
            if dependencies:
                source["memory_sources"] = dependencies
            sources.append(source)
            used += cost
    sources.sort(key=lambda s: s["id"])
    return sources


def context(db, item, mid, question, *, budget=None):
    """返回当前权威状态和按历史额度选择的原文。"""
    return (
        authoritative_facts(db, item) + basic_memory.enabled_rows(db, item=item),
        history_sources(db, item, mid, question,
                        HISTORY_BUDGET if budget is None else budget),
    )
