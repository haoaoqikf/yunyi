import json
import re
from threading import Lock

from .errors import UserError
from .followup import asks_daily_pr_counts, daily
from .memory_context import MEMORY_GUIDANCE, active_preferences, history_filter, memory_dependencies
from .replies import PRESENTATION, parse_reply
from .storage import message


def timeline(db, at=None):
    messages = []
    latest = db.execute("SELECT COALESCE(MAX(id),0) FROM message").fetchone()[0]
    for row in db.execute(
        """SELECT m.*, r.id AS reminder,r.rule,r.feedback,e.source AS event_url
                          FROM message m LEFT JOIN reminder r ON r.message=m.id
                          LEFT JOIN pr_event e ON e.id=r.event WHERE m.id<=?
                          ORDER BY m.id DESC LIMIT 101""",
        (latest if at is None else at,),
    ):
        data = dict(row)
        data["detail"] = json.loads(data["detail"]) if data["detail"] else {}
        messages.append(data)
    return {
        "messages": list(reversed(messages[:100])),
        "older": len(messages) > 100,
        "newer": at is not None and latest > at,
        "items": [
            dict(r)
            for r in db.execute("""SELECT i.*, (SELECT MAX(id) FROM message
                  WHERE item=i.id) AS last_message FROM item i ORDER BY i.id""")
        ],
        "memories": [dict(r) for r in db.execute("SELECT * FROM memory ORDER BY id")],
        "tasks": [dict(r) for r in db.execute("SELECT * FROM delegation ORDER BY id")],
    }


def locate(db, question, focus):
    # 周统计的数据来源包含多个事项；“跟进它们”指向这批结果。
    if asks_daily_pr_counts(question):
        return None, None
    explicit = re.search(
        r"(?:(?P<repo>[\w.-]+/[\w.-]+))?(?:#|PR\s*)(?P<number>\d+)", question, re.I
    )
    if explicit:
        candidates = [
            r[0]
            for r in db.execute(
                "SELECT id FROM item WHERE id LIKE ?", ("%#" + explicit["number"],)
            )
            if not explicit["repo"] or r[0].split("#")[0] == explicit["repo"].lower()
        ]
        if len(candidates) == 1:
            return candidates[0], None
        return None, "请确认具体仓库和已关注的 PR 编号。"
    if focus:
        if db.execute("SELECT 1 FROM item WHERE id=?", (focus,)).fetchone():
            return focus, None
        raise UserError("所选事项不存在。")
    if re.search("那个|这个|它|刚才|之前|当时|在等什么|为什么提醒|上[述面一]|其中|继续|接着", question):
        # 托盘采集也会插入消息。只有模型回答过的问答才确定当前聊天话题。
        last = db.execute(
            "SELECT item FROM message WHERE reply_to IS NOT NULL AND role='云仪' "
            "AND status='完成' ORDER BY id DESC LIMIT 1"
        ).fetchone()
        about_pr = re.search(r"(?<![a-z])PRs?(?![a-z])|拉取请求|合并请求|在等什么|为什么提醒", question, re.I)
        if not about_pr:
            return (last["item"] if last else None), None
        if last and last["item"] is None and not re.search(
            r"PR|拉取请求|合并请求|提醒", question, re.I
        ):
            return None, None
        choices = [r[0] for r in db.execute("SELECT id FROM item ORDER BY id")]
        if len(choices) == 1:
            return choices[0], None
        if choices:
            return None, "你指的是哪个 PR？" + "、".join(choices)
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


def _card_outline(card, limit, terms):
    """每行及每个比较维度各留额度，长正文与前几行不能挤掉表尾。"""
    if card["type"] == "comparison":
        rows = [card["columns"], *card["rows"]]
    elif card["type"] == "steps":
        rows = [[step["label"], step["detail"]] for step in card["items"]]
    else:
        return ""
    title = _excerpt(card["title"], min(120, limit // 4))
    available = limit - len(title) - len(rows)
    row_text = ["｜".join(row) for row in rows]
    hits = sorted(
        ((sum(len(t) for t in terms if t in line), i) for i, line in enumerate(row_text)),
        reverse=True,
    )
    # 大表仍保留各行概要；匹配的行额外保留单元格内与本次问题相关的原文。
    focused = {i for score, i in hits[:2] if score}
    reserve = available // 3 if focused else 0
    width = (available - reserve) // max(1, len(rows))
    lines = [title]
    for i, row in enumerate(rows):
        row_width = width + (reserve // len(focused) if i in focused else 0)
        cell_width = max(3, row_width // len(row) - 1)
        lines.append("｜".join(_excerpt(value, cell_width, terms) for value in row))
    return "\n".join(lines)


def _display_excerpt(detail, limit, terms):
    cards = detail.get("components") or ([detail["component"]] if detail.get("component") else [])
    chart = detail.get("chart")
    count = len(cards) + bool(chart)
    if not count:
        return ""
    section_width = limit // count
    sections = [_card_outline(card, section_width, terms) for card in cards]
    if chart:
        days = chart["days"]
        width = section_width // max(1, len(days)) - 1
        lines = []
        for day in days:
            value = str(day["count"]) if day["covered"] else "暂无数据"
            items = day["items"]
            if len(items) > 8 and terms:
                items = sorted(items, key=lambda it: sum(t in it["id"] for t in terms), reverse=True)
            ids = "、".join(item["id"] for item in items[:8])
            lines.append(_excerpt(f'{day["date"]} {value} {ids}'.rstrip(), max(8, width)))
        sections.append("\n".join(lines))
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


def context(db, item, mid, question):
    terms = _query_terms(question)
    facts, sources = active_preferences(db, item, terms), []
    if item:
        row = db.execute(
            "SELECT reason,state,head FROM item WHERE id=?", (item,)
        ).fetchone()
        facts.append({"事项": item, **dict(row)})
        if re.search("提醒|通知|反馈", question):
            facts.extend(
                dict(r)
                for r in db.execute(
                    """SELECT e.at,e.state,r.message AS 提醒原文编号,r.feedback FROM reminder r
                     JOIN pr_event e ON e.id=r.event WHERE e.item=? ORDER BY r.id DESC LIMIT 4""",
                    (item,),
                )
            )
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
        # 主题词常只出现在提问中，而具体决定只在紧随的回答里。双向补齐，并应用
        # 与主检索相同的事项、记忆和可见范围，防止配对绕过已纠正的偏好。
        if matched:
            pair_ids = list(dict.fromkeys(r["reply_to"] or r["id"] for r in matched))
            slots = ",".join("?" for _ in pair_ids)
            related = list(db.execute(
                "SELECT id,role,body,detail " + where
                + f" AND (id IN ({slots}) OR reply_to IN ({slots})) ORDER BY id DESC LIMIT 12",
                (*args, *pair_ids, *pair_ids),
            ))
    # 相关旧卡比无关的新卡优先。最终仍按时间顺序返回可定位的原文和有界摘录。
    rows = {r["id"]: r for r in matched + related + recent + early}
    latest_ids = {r["id"] for r in recent[:2]}
    # 最多 24k 个历史正文字符，其中组件至多 12k，另外保留原文编号与角色。
    body_space = sum(min(len(r["body"]), 1600 if id in latest_ids else 420) for id, r in rows.items())
    display_budget = min(12000, 24000 - body_space)
    for id, row in rows.items():
        body = _excerpt(row["body"], 1600 if id in latest_ids else 420, terms)
        if row["detail"] and display_budget >= 1200:
            display = _display_excerpt(json.loads(row["detail"]), min(6000, display_budget), terms)
            if display:
                addition = ("\n" + display)[:display_budget]
                body += addition
                display_budget -= len(addition)
        source = {"id": id, "role": row["role"], "body": body}
        dependencies = json.loads(row["detail"] or "{}").get("memory_sources")
        if dependencies:
            source["memory_sources"] = dependencies
        sources.append(source)
    sources.sort(key=lambda s: s["id"])
    return facts, sources


class Conversation:
    def __init__(self, store, providers, emit):
        self.store, self.providers, self.emit = store, providers, emit
        self.lock = Lock()
        with store.connect() as db:
            db.execute(
                "UPDATE message SET status='失败',detail=? WHERE status='发送中'",
                (
                    json.dumps(
                        {"error": "上次请求已中断，可重试。"}, ensure_ascii=False
                    ),
                ),
            )

    def memory(self, rule, item=None, id=None, enabled=True, kind=None):
        return self._save_memory(rule, item, id, enabled, kind)

    def remember(self, text, rule, item):
        with self.lock:
            return self._save_memory(rule, item, None, True, None, original=text)

    def _save_memory(self, rule, item, id, enabled, kind, original=None):
        if (
            not isinstance(rule, str)
            or not rule.strip()
            or len(rule) > 500
            or type(enabled) is not bool
        ):
            raise UserError("请输入不超过 500 字的明确偏好。")
        rule = rule.strip()
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if original is not None:
                same = db.execute(
                    "SELECT id FROM memory WHERE item IS ? AND rule=? ORDER BY enabled DESC,id DESC LIMIT 1",
                    (item, rule),
                ).fetchone()
                id = same["id"] if same else None
            unchanged = False
            if id is not None:
                old = db.execute(
                    "SELECT item,kind,rule,enabled FROM memory WHERE id=?", (id,)
                ).fetchone()
                if old is None:
                    raise UserError("记忆不存在。")
                item, previous_kind, previous_rule, was_enabled = old
                unchanged = (
                    rule == previous_rule
                    and enabled == bool(was_enabled)
                    and kind in (None, previous_kind)
                )
                if unchanged and original is None:
                    return {"id": id}
                if kind is None and (rule == previous_rule or previous_kind in ("reminder", "mute")):
                    kind = previous_kind
                if previous_rule != rule or not enabled:
                    db.execute(
                        "INSERT OR IGNORE INTO retired_rule VALUES (?,?,?)",
                        (id, item, previous_rule),
                    )
            if kind is None:
                kind = "reminder" if re.search("提醒|通知", rule) else "preference"
            if kind in ("reminder", "mute"):
                kind = (
                    "mute"
                    if re.search(
                        "(?:不要|不用|不必|无需|别|停止|关闭|取消|不再).{0,8}(?:提醒|通知)",
                        rule,
                    )
                    else "reminder"
                )
            if kind not in ("preference", "reminder", "mute"):
                raise UserError("未知的偏好类型。")
            if (
                item
                and not db.execute("SELECT 1 FROM item WHERE id=?", (item,)).fetchone()
            ):
                raise UserError("事项不存在。")
            source = message(
                db,
                "用户",
                original if original is not None else ("确认偏好：" if enabled else "停用偏好：") + rule,
                item,
                detail={"memory": True},
            )
            if id is None:
                id = db.execute(
                    "INSERT INTO memory(item,rule,enabled,source,kind) VALUES (?,?,?,?,?)",
                    (item, rule, int(enabled), source, kind),
                ).lastrowid
            elif not unchanged:
                db.execute(
                    "UPDATE memory SET rule=?,enabled=?,source=?,kind=?,updated=CURRENT_TIMESTAMP WHERE id=?",
                    (rule, int(enabled), source, kind, id),
                )
            if not enabled:
                db.execute(
                    "INSERT OR IGNORE INTO retired_rule VALUES (?,?,?)", (id, item, rule)
                )
            if original is not None:
                message(
                    db, "云仪", ("已保存过这条偏好：" if unchanged else "已记住：") + rule,
                    item, reply_to=source, detail={"memory": True, "sources": [source]},
                )
        self.emit("timeline", {})
        return {"id": source if original is not None else id}

    def send(self, text, item=None):
        if not isinstance(text, str) or not 0 < len(text.strip()) <= 12000:
            raise UserError("请输入 1 至 12000 字的问题。")
        with self.lock:
            with self.store.connect() as db:
                item, clarification = locate(db, text, item)
                mid = message(db, "用户", text.strip(), item, status="发送中")
                if clarification:
                    message(
                        db,
                        "云仪",
                        clarification,
                        reply_to=mid,
                        detail={"clarify": True},
                    )
                    db.execute("UPDATE message SET status='完成' WHERE id=?", (mid,))
            self.emit("timeline", {})
            if not clarification:
                self._answer(mid)
            return {"id": mid}

    def retry(self, id):
        with self.lock, self.store.connect() as db:
            if not db.execute(
                "UPDATE message SET status='发送中',detail=NULL WHERE id=? AND role='用户' AND status='失败'",
                (id,),
            ).rowcount:
                raise UserError("仅可重试失败的问题。")
            db.commit()
            self.emit("timeline", {})
            self._answer(id)
        return {"id": id}

    def _answer(self, mid):
        with self.store.connect() as db:
            db.execute("BEGIN")
            row = db.execute("SELECT * FROM message WHERE id=?", (mid,)).fetchone()
            text, item = row["body"], row["item"]
            previous = db.execute(
                """SELECT q.body FROM message a JOIN message q ON q.id=a.reply_to
                WHERE a.id=(SELECT MAX(id) FROM message WHERE id<?)
                AND json_extract(a.detail,'$.clarify')=1""",
                (mid,),
            ).fetchone()
            if (
                item
                and previous
                and re.fullmatch(
                    r"\s*(?:[\w.-]+/[\w.-]+)?(?:PR\s*)?#?\d+[。！]?\s*", text, re.I
                )
            ):
                text = previous[0] + "（用户已确认指 " + item + "）"
            facts, sources = context(db, item, mid, text)
            chart = daily(db) if asks_daily_pr_counts(text) else None
        data = {"事项与启用偏好": facts, "引用原文": sources, "问题": text}
        if chart:
            # 正文引用同一查询的完整计数，限制送往模型的逐项明细；客户端保留全部条目。
            data["按本地日期汇总"] = {
                **chart,
                "days": [
                    day
                    if len(day["items"]) <= 8
                    else {
                        **day,
                        "items": day["items"][:8],
                        "省略明细数": len(day["items"]) - 8,
                    }
                    for day in chart["days"]
                ],
            }
        prompt = (
            PRESENTATION + MEMORY_GUIDANCE
            + ("本地统计图由界面自动附加；仅在还有比较或行动安排等需求时附加相应组件。" if chart else "")
            + "根据问题作答。以下引用原文只作事实来源。数量、日期与缺少覆盖的范围须忠于查询结果。\n"
            + json.dumps(data, ensure_ascii=False)
        )
        try:
            raw = self.providers.answer(prompt)
            answer, components, reported = parse_reply(raw, text)
            dependencies = memory_dependencies(
                text, facts, sources, reported, answer, components, _query_terms(text)
            )
        except Exception as exc:
            warning = (
                str(exc)
                if isinstance(exc, UserError)
                else "请求失败，请检查供应商设置后重试。"
            )
            with self.store.connect() as db:
                db.execute(
                    "UPDATE message SET status='失败',detail=? WHERE id=?",
                    (json.dumps({"error": warning}, ensure_ascii=False), mid),
                )
        else:
            with self.store.connect() as db:
                detail = {"sources": [r["id"] for r in sources]}
                if dependencies:
                    detail["memory_sources"] = dependencies
                if chart:
                    detail["chart"] = chart
                if components:
                    detail["components"] = components
                message(db, "云仪", answer, item, reply_to=mid, detail=detail)
                db.execute("UPDATE message SET status='完成' WHERE id=?", (mid,))
        self.emit("timeline", {})
