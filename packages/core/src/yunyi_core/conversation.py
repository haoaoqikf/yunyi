import json
import re
from threading import Lock

from .errors import UserError
from .followup import daily
from .replies import PRESENTATION, unpack_reply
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
    if re.search("那个|这个|它|刚才|之前|当时|在等什么|为什么提醒", question):
        choices = [r[0] for r in db.execute("SELECT id FROM item ORDER BY id")]
        if len(choices) == 1:
            return choices[0], None
        if choices:
            return None, "你指的是哪个 PR？" + "、".join(choices)
    return None, None


def context(db, item, mid, question):
    facts, sources = [], []
    if item:
        row = db.execute(
            "SELECT reason,state,head FROM item WHERE id=?", (item,)
        ).fetchone()
        facts.append({"事项": item, **dict(row)})
        facts.extend(
            dict(r)
            for r in db.execute(
                "SELECT rule,source FROM memory WHERE enabled=1 AND (item=? OR item IS NULL) ORDER BY id DESC LIMIT 8",
                (item,),
            )
        )
        if re.search("提醒|通知|反馈", question):
            facts.extend(
                dict(r)
                for r in db.execute(
                    """SELECT e.at,e.state,r.message AS 提醒原文编号,r.feedback FROM reminder r
                     JOIN pr_event e ON e.id=r.event WHERE e.item=? ORDER BY r.id DESC LIMIT 4""",
                    (item,),
                )
            )
    else:
        facts.extend(
            dict(r)
            for r in db.execute(
                "SELECT rule,source FROM memory WHERE enabled=1 AND item IS NULL LIMIT 8"
            )
        )
    # 每次从当前事实重建摘要，排除失效摘要及已变更偏好的旧引用。
    cutoff = db.execute(
        "SELECT COALESCE(MAX(source),0) FROM memory WHERE item IS NULL OR item=?",
        (item,),
    ).fetchone()[0]
    args = (item, mid, cutoff)
    where = """FROM message m WHERE item IS ? AND id<? AND status='完成'
               AND (id>? OR role='用户')
               AND (detail IS NULL OR json_extract(detail,'$.memory') IS NULL)
               AND NOT EXISTS (SELECT 1 FROM retired_rule old WHERE
                   (old.item IS NULL OR old.item=m.item) AND instr(m.body,old.rule)>0)"""
    recent = list(
        db.execute("SELECT id,role,body,detail " + where + " ORDER BY id DESC LIMIT 8", args)
    )
    early = list(
        db.execute("SELECT id,role,body,detail " + where + " ORDER BY id LIMIT 2", args)
    )
    # 先检索问题中的标识及中文词片，再为近期原文留出固定额度。
    words = re.findall(r"[A-Za-z][A-Za-z0-9_-]+|[\u4e00-\u9fff]{2,}", question)
    terms = {w for w in words if w.isascii()}
    for word in words:
        if not word.isascii():
            terms.update(word[i : i + 2] for i in range(len(word) - 1))
    terms.difference_update(
        {"之前", "当时", "那个", "这个", "什么", "怎么", "我们", "如何"}
    )
    matched = []
    if terms:
        terms = sorted(terms)[:24]
        score = " + ".join("CASE WHEN instr(body,?)>0 THEN 1 ELSE 0 END" for _ in terms)
        matched = list(
            db.execute(
                f"SELECT id,role,body,detail,({score}) AS rank "
                + where
                + " AND rank>0 ORDER BY rank DESC,id DESC LIMIT 4",
                (*terms, *args),
            )
        )
    for row in sorted(
        {r["id"]: r for r in early + matched + recent}.values(), key=lambda r: r["id"]
    ):
        excerpt = row["body"]
        component = json.loads(row["detail"] or "{}").get("component")
        if component:
            excerpt += " " + json.dumps(component, ensure_ascii=False)
        sources.append({"id": row["id"], "role": row["role"], "body": excerpt[:420]})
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
        if (
            not isinstance(rule, str)
            or not rule.strip()
            or len(rule) > 500
            or type(enabled) is not bool
        ):
            raise UserError("请输入不超过 500 字的明确偏好。")
        with self.store.connect() as db:
            if id is not None:
                old = db.execute(
                    "SELECT item,kind,rule FROM memory WHERE id=?", (id,)
                ).fetchone()
                if old is None:
                    raise UserError("记忆不存在。")
                item, kind, previous = old
                db.execute(
                    "INSERT OR IGNORE INTO retired_rule VALUES (?,?,?)",
                    (id, item, previous),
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
                ("确认偏好：" if enabled else "停用偏好：") + rule,
                item,
                detail={"memory": True},
            )
            if id is None:
                id = db.execute(
                    "INSERT INTO memory(item,rule,enabled,source,kind) VALUES (?,?,?,?,?)",
                    (item, rule.strip(), int(enabled), source, kind),
                ).lastrowid
            else:
                db.execute(
                    "UPDATE memory SET rule=?,enabled=?,source=?,updated=CURRENT_TIMESTAMP WHERE id=?",
                    (rule.strip(), int(enabled), source, id),
                )
        self.emit("timeline", {})
        return {"id": id}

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
            chart = (
                daily(db)
                if re.search("七天|7天|7 天|一周", text)
                and re.search("每天|每日|多少|统计", text)
                and re.search("PR|拉取请求|待处理|需要.{0,3}处理", text, re.I)
                else None
            )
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
            ("用简短文字解释统计图。" if chart else PRESENTATION)
            + "根据问题作答。以下引用原文只作事实来源。数量、日期与缺少覆盖的范围须忠于查询结果。\n"
            + json.dumps(data, ensure_ascii=False)
        )
        try:
            answer = self.providers.answer(prompt)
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
                if chart:
                    detail["chart"] = chart
                else:
                    answer, component = unpack_reply(answer)
                    if component:
                        detail["component"] = component
                message(db, "云仪", answer, item, reply_to=mid, detail=detail)
                db.execute("UPDATE message SET status='完成' WHERE id=?", (mid,))
        self.emit("timeline", {})
