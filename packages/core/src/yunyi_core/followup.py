import re
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from threading import Event, Lock
from urllib.parse import urlsplit

import httpx
from tzlocal import get_localzone

from .config import Config
from .errors import UserError
from .storage import message, save_setting, setting

REPO = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+")
WAIT, ACTION = "等待审查", "需要修改"


class PollPaused(Exception):
    pass


class GitHub:
    def __init__(self, token, cache=None):
        self.cache = cache if cache is not None else OrderedDict()
        self.request = None
        self.client = httpx.Client(
            base_url="https://api.github.com",
            timeout=20,
            headers={
                "Authorization": "Bearer " + token,
                "Accept": "application/vnd.github+json",
            },
        )

    def _page(self, path):
        cached = self.cache.get(path)
        headers = {"If-None-Match": cached[0]} if cached else {}
        send = self.request or self.client.get
        response = send(path, headers=headers)
        if cached and response.status_code == 304:
            self.cache.move_to_end(path)
            return cached[1:]
        response.raise_for_status()
        values, next_url = response.json(), response.links.get("next", {}).get("url")
        if tag := response.headers.get("etag"):
            self.cache[path] = (tag, values, next_url)
            self.cache.move_to_end(path)
            if len(self.cache) > 64:
                self.cache.popitem(last=False)
        return values, next_url

    def get(self, path):
        return self._page(path)[0]

    def pages(self, path):
        url = path + "?per_page=100"
        while url:
            values, url = self._page(url)
            yield from values
            if url and (urlsplit(url).scheme, urlsplit(url).netloc) != (
                "https",
                "api.github.com",
            ):
                raise UserError("GitHub 分页地址无效。")


def history(pr, timeline, reviews):
    """重放提交、审查和开关状态；普通评论不会覆盖修改请求。"""
    changes = []
    dismissed = {}
    for event in timeline:
        kind = event.get("event")
        if kind == "committed":
            changes.append(
                (event["committer"]["date"], 0, event["sha"], "head", event["sha"])
            )
        elif kind in ("closed", "reopened", "merged", "review_dismissed"):
            if kind == "review_dismissed":
                prior = event.get("dismissed_review", {})
                dismissed[prior.get("review_id")] = str(prior.get("state", "")).upper()
            changes.append(
                (
                    event["created_at"],
                    2,
                    str(event["id"]),
                    kind,
                    event.get("dismissed_review", {}).get("review_id"),
                )
            )
    for review in reviews:
        if review.get("state") == "DISMISSED":
            review = {**review, "state": dismissed.get(review["id"])}
        if review.get("submitted_at") and review["state"] in {
            "CHANGES_REQUESTED",
            "APPROVED",
        }:
            changes.append(
                (review["submitted_at"], 1, str(review["id"]), "review", review)
            )
    head, closed, votes = None, None, {}
    rows = []
    for at, _, id, kind, value in sorted(changes, key=lambda entry: entry[:3]):
        if kind == "head":
            head = value
        elif kind == "review":
            votes[(value["commit_id"], value["user"]["login"])] = (
                value["state"],
                value["id"],
            )
        elif kind == "review_dismissed":
            votes = {k: v for k, v in votes.items() if v[1] != value}
        else:
            closed = {"closed": "已关闭", "merged": "已合并", "reopened": None}[kind]
        state = closed or (
            ACTION
            if any(
                commit == head and vote[0] == "CHANGES_REQUESTED"
                for (commit, _), vote in votes.items()
            )
            else WAIT
        )
        rows.append((f"{kind}/{id}", at, state))
    head = pr["head"]["sha"]
    state = (
        "已合并"
        if pr.get("merged")
        else "已关闭"
        if pr["state"] == "closed"
        else ACTION
        if any(
            commit == head and vote[0] == "CHANGES_REQUESTED"
            for (commit, _), vote in votes.items()
        )
        else WAIT
    )
    latest = max(pr["updated_at"], rows[-1][1] if rows else "")
    rows.append((f"snapshot/{head}/{latest}/{state}", latest, state))
    return rows


class Followup:
    def __init__(self, store, vault, emit, factory=None, config=None, trust=None):
        self.store, self.vault, self.emit = store, vault, emit
        self.config = config or Config(store, vault)
        self.trust = trust
        self.cache = OrderedDict()
        self.factory = factory or (lambda token: GitHub(token, self.cache))
        self.lock = Lock()

    def config_view(self):
        with self.store.connect() as db:
            return {
                "repo": setting(db, "repo", ""),
                "has_key": bool(self.vault.get("github")),
            }

    def configure(self, repo, key=None):
        repo = (repo or "").strip().lower()
        if key is None and not self.vault.get("github"):
            raise UserError("请配置只读 GitHub 凭据。")
        result = self.config.set("github_repo", repo)
        if key is not None:
            self.config.set("github_token", key, origin="用户")
        self.cache.clear()
        if result["changed"]:
            with self.lock, self.store.connect() as db:
                save_setting(db, "covered_through", None)
        return {}

    def follow(self, number, reason, repo=None, source=None):
        if type(number) is not int or number < 1 or not 0 < len(reason.strip()) <= 2000:
            raise UserError("请填写 PR 编号与等待原因。")
        with self.lock, self.store.connect() as db:
            scope = setting(db, "repo")
            if not scope or (repo and repo.lower() != scope):
                raise UserError("还没有授权 GitHub 仓库。告诉我 owner/repo，我在对话里发起授权。")
            item = f"{scope}#{number}"
            if not db.execute("SELECT 1 FROM item WHERE id=?", (item,)).fetchone():
                save_setting(db, "covered_through", None)
            db.execute(
                """INSERT INTO item(id,reason) VALUES (?,?) ON CONFLICT(id)
                       DO UPDATE SET reason=excluded.reason""",
                (item, reason.strip()),
            )
            if source:
                # 工具调用时原问题已是用户消息，只把它挂到事项上，避免重复一条。
                db.execute("UPDATE message SET item=? WHERE id=?", (item, source))
            else:
                message(db, "用户", f"关注 {item}，{reason.strip()}", item)
        self.emit("timeline", {})
        return {"item": item}

    def _require_poll_access(self, revision):
        if revision is not None and not self.trust.still_permits("github", revision):
            raise PollPaused()

    def _request(self, api, revision, path, **kwargs):
        stopped = Event()

        def dispatch(_):
            self._require_poll_access(revision)

        try:
            operation, _ = self.trust.start("github", dispatch, stopped.set, task="github.poll")
        except UserError:
            raise PollPaused() from None
        outcome = "待核实"
        try:
            if stopped.is_set() or not self.trust.still_permits("github", revision):
                raise PollPaused()
            response = api.client.get(path, **kwargs)
            outcome = "完成"
            if stopped.is_set() or not self.trust.still_permits("github", revision):
                raise PollPaused()
            return response
        finally:
            self.trust.finish(operation, outcome)

    def poll(self):
        try:
            return self._poll()
        except PollPaused:
            return {"paused": True}

    def _poll(self):
        alerts = []
        missing = []
        with self.lock:
            revision = None
            if self.trust is not None:
                revision = self.trust.snapshot()["revision"]
                self._require_poll_access(revision)
            with self.store.connect() as db:
                scope = setting(db, "repo")
                items = [
                    r[0]
                    for r in db.execute("SELECT id FROM item")
                    if r[0].split("#")[0] == scope
                ]
            if not items:
                return {}
            token = self.vault.get("github")
            if not token:
                raise UserError("GitHub 只读凭据缺失。")
            api = self.factory(token)
            if revision is not None:
                api.request = lambda path, **kwargs: self._request(api, revision, path, **kwargs)
            try:
                user = api.get("/user")["login"].casefold()
                for item in items:
                    number = item.split("#")[1]
                    path = f"/repos/{scope}"
                    try:
                        pr = api.get(f"{path}/pulls/{number}")
                        rows = history(
                            pr,
                            api.pages(f"{path}/issues/{number}/timeline"),
                            api.pages(f"{path}/pulls/{number}/reviews"),
                        )
                    except httpx.HTTPStatusError as exc:
                        if exc.response.status_code not in {404, 410}:
                            raise
                        missing.append(item)
                        continue
                    self._require_poll_access(revision)
                    with self.store.connect() as db:
                        alerts.extend(self._apply(db, item, pr, rows, user))
            except (httpx.HTTPError, KeyError, ValueError):
                raise UserError(
                    "GitHub 采集失败，请检查网络、仓库及只读权限。"
                ) from None
            finally:
                api.client.close()
                for alert in alerts:
                    self.emit("reminder", alert)
            if missing:
                self.emit("timeline", {})
                raise UserError(
                    "部分 PR 无法读取，请检查 " + "、".join(missing[:3]) + "。"
                )
            self._require_poll_access(revision)
            with self.store.connect() as db:
                today = datetime.now(get_localzone()).date()
                last = setting(db, "covered_through")
                start = (
                    min(datetime.fromisoformat(last).date(), today) if last else today
                )
                db.executemany(
                    "INSERT OR IGNORE INTO coverage VALUES (?)",
                    (
                        ((start + timedelta(days=n)).isoformat(),)
                        for n in range((today - start).days + 1)
                    ),
                )
                save_setting(db, "covered_through", today.isoformat())
        self.emit("timeline", {})
        return {"items": len(items)}

    def _apply(self, db, item, pr, rows, user):
        current = db.execute(
            "SELECT cursor,state FROM item WHERE id=?", (item,)
        ).fetchone()
        baseline = current["cursor"] is None
        state = current["state"]
        alerts = []
        for key, at, new in rows:
            # 远端分页可在中断后重读，外部事件键与事项更新在同一事务提交。
            event = item + "/" + key
            if not baseline and at < current["cursor"]:
                continue
            change = not baseline and state != new and at >= (current["cursor"] or "")
            authored = pr["user"]["login"].casefold() == user
            action = change and new == ACTION and authored
            inserted = db.execute(
                "INSERT OR IGNORE INTO pr_event VALUES (?,?,?,?,?,?)",
                (event, item, at, new, pr["html_url"], int(action)),
            ).rowcount
            if not inserted:
                continue
            if change:
                mid = message(
                    db, "云仪", f"{item} · {new}", item, detail={"event": event}
                )
                if action:
                    rule = db.execute(
                        """SELECT id,enabled,rule,kind FROM memory WHERE (item=? OR item IS NULL)
                           AND kind IN ('reminder','mute') ORDER BY (item IS NOT NULL) DESC,source DESC LIMIT 1""",
                        (item,),
                    ).fetchone()
                    if rule is None or bool(rule["enabled"]) != (
                        rule["kind"] == "mute"
                    ):
                        source = (
                            f"记忆 {rule['id']} · {rule['rule']}"
                            if rule
                            else "关注的 PR 收到有效修改请求"
                        )
                        rid = db.execute(
                            "INSERT INTO reminder(event,rule,message) VALUES (?,?,?)",
                            (event, source, mid),
                        ).lastrowid
                        alerts.append(
                            {
                                "id": rid,
                                "message": mid,
                                "item": item,
                                "text": f"{item} 需要修改",
                            }
                        )
            state = new
        final = rows[-1][2]
        if baseline:
            message(db, "云仪", f"{item} · 首次采集，{final}", item)
        db.execute(
            "UPDATE item SET cursor=?, head=?,state=? WHERE id=?",
            (
                max([current["cursor"] or ""] + [r[1] for r in rows]),
                pr["head"]["sha"],
                final,
                item,
            ),
        )
        # 恢复采集时按历史记录状态转换，只为当前仍需处理的事项弹出通知。
        return alerts[-1:] if final == ACTION else []

    def feedback(self, id, value):
        if value not in {"有用", "无需提醒"}:
            raise UserError("未知的反馈选项。")
        with self.store.connect() as db:
            if not db.execute(
                "UPDATE reminder SET feedback=? WHERE id=?", (value, id)
            ).rowcount:
                raise UserError("提醒已不存在。")
        self.emit("timeline", {})
        return {}


def asks_daily_pr_counts(question):
    """只为已有的滚动七日本地查询生成图表。"""
    week = re.search(
        r"(?<![\d零一二三四五六七八九十百千万])(?:(?:七|7)\s*(?:个)?(?:自然日|天)|一周)",
        question,
    )
    by_day = re.search(r"每天|每日|逐日|按日|哪(?:一|些)?天|哪些日子|多少|统计", question)
    pull_requests = re.search(r"(?<![a-z])PRs?(?![a-z])|合并请求|拉取请求", question, re.I)
    if week and re.search(r"(?:未来|接下来|今后)(?:的)?\s*$", question[:week.start()]):
        return False
    return bool(week and by_day and pull_requests)


def daily(db, today=None, zone=None):
    zone = zone or get_localzone()
    today = today or datetime.now(zone).date()
    days = [today - timedelta(days=i) for i in reversed(range(7))]

    def utc(day):
        return (
            datetime.combine(day, datetime.min.time(), zone)
            .astimezone(timezone.utc)
            .strftime("%Y-%m-%dT%H:%M:%SZ")
        )

    covered = {
        r[0]
        for r in db.execute(
            "SELECT day FROM coverage WHERE day BETWEEN ? AND ?",
            (days[0].isoformat(), today.isoformat()),
        )
    }
    items = {day.isoformat(): {} for day in days}
    for row in db.execute(
        """SELECT item,source,at FROM pr_event WHERE needs_action=1
                          AND at>=? AND at<? ORDER BY at,item""",
        (utc(days[0]), utc(today + timedelta(days=1))),
    ):
        day = datetime.fromisoformat(row["at"]).astimezone(zone).date().isoformat()
        items[day][row["item"]] = {"id": row["item"], "url": row["source"]}
    return {
        "type": "bar",
        "days": [
            {
                "date": day,
                "covered": day in covered,
                "count": len(values) if day in covered else None,
                "items": list(values.values()),
            }
            for day, values in items.items()
        ],
    }
