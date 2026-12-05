"""会话发现投影、只读动态信号和用户明确登记的发布观察。"""

import hashlib
import json
import os
import re
from datetime import datetime, timedelta, timezone
from threading import Event, Thread
from time import monotonic
from urllib.parse import quote
from xml.etree.ElementTree import ParseError
from uuid import uuid4

from .agent.capabilities import DISCOVERY_CAPABILITIES, background_capability
from .discovery_feeds import FEEDS, FRESH, fetch_feed, parse_feed
from .errors import UserError
from .execution_trust import TRUST_SETTING
from .storage import message, setting

REQUEST = re.compile(
    r"(?:请(?:帮我)?|帮我)?\s*(?:为(?P<project>[\w .-]{1,60}?)\s*)?"
    r"(?P<action>停止关注|不用关注|暂停关注|继续关注|关注)\s*"
    r"(?P<target>OpenUI|Tauri|ECharts|(?:https://github\.com/)?[a-z0-9_-]{1,39}/[a-z0-9_.-]{1,80})(?:\s*的?(?:发布|新进展|更新))?",
    re.I,
)
NAMED_PROJECT = re.compile(r'(?:项目|应用|工程)(?:叫|名为|[:：])?\s*[「《“"]([^」》”"]{1,60})[」》”"]')
PROJECT = re.compile(r"[\w][\w .-]{0,59}")
REPO = re.compile(r"[a-zA-Z0-9_-]{1,39}/[a-zA-Z0-9_.-]{1,80}")
VERSION = re.compile(r"v?\d+(?:\.\d+){1,3}(?:[-+][\w.-]{1,40})?", re.I)
IMPORTANT = re.compile(r"breaking|security|vulnerab|不兼容|破坏性|安全漏洞", re.I)
AFFECTED = re.compile(r"\b(?:affects?|impacts?|vulnerable versions?|affected versions?)\b|影响版本|受影响版本", re.I)
UNCERTAIN = re.compile(r"\b(?:no|not|unaffected|may|might|potential|if|except)\b|未受影响|不影响|可能|除外", re.I)
MAX_WATCHES = 16
# 这是来源与示例目录，不是仓库特有采集逻辑；可显式指定其他公开仓库。
CATALOG = (
    ("OpenUI", "thesysdev/openui", ("stream", "render", "flowchart", "流式", "渲染", "流程图")),
    ("Tauri", "tauri-apps/tauri", ("webview", "windows", "notification", "tray", "通知", "托盘")),
    ("ECharts", "apache/echarts", ("render", "legend", "series", "dataset", "图表", "图例")),
)


def collector(repo):
    # repo 已通过严格字符校验；指令固定，不拼接正文或项目名，不传凭据。
    return f"""[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
try {{
  $response=Invoke-RestMethod -Uri 'https://api.github.com/repos/{repo}/releases?per_page=12' -Headers @{{'User-Agent'='Yunyi';'Accept'='application/vnd.github+json'}} -MaximumRedirection 0 -TimeoutSec 20
  $items=@(foreach($r in $response) {{
    if($r -and -not $r.draft -and -not $r.prerelease -and $r.published_at) {{
      $b=[string]$r.body
      $t=[string]$r.name
      $date=([DateTimeOffset]$r.published_at).UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ssZ')
      @{{tag=[string]$r.tag_name;title=$t.Substring(0,[Math]::Min(140,$t.Length));body=$b.Substring(0,[Math]::Min(1250,$b.Length));published=$date}}
    }}
  }})
  $payload=@{{kind='project-releases';version=1;items=$items}} | ConvertTo-Json -Depth 5 -Compress
  if([Text.Encoding]::UTF8.GetByteCount($payload) -gt 60000) {{
    foreach($i in $items) {{ $i.body=$i.body.Substring(0,[Math]::Min(500,$i.body.Length)) }}
    $payload=@{{kind='project-releases';version=1;items=$items}} | ConvertTo-Json -Depth 5 -Compress
  }}
  $payload
}} catch {{ '{{"kind":"failed"}}' }}
"""


def record(db, row, run, result):
    watch = db.execute("SELECT * FROM project_watch WHERE task=?", (row["id"],)).fetchone()
    if not watch:
        return None
    alerts = []
    terms = json.loads(watch["terms"])
    for item in sorted(result["items"], key=lambda x: x["published"]):
        tag, published = item["tag"], item["published"]
        title = clean(item["title"] or tag)
        url = f"https://github.com/{watch['repo']}/releases/tag/{quote(tag, safe='/')}"
        relevant, impact = [], []
        installed = watch["installed"].lstrip("vV")
        version = re.compile(rf"(?<![\w.])v?{re.escape(installed)}(?![\w.-])", re.I) if installed else None
        for line in (item["title"] + "\n" + item["body"]).splitlines():
            if not line.strip():
                continue
            lowered = line.casefold()
            if "*" in terms or any(term in lowered for term in terms):
                relevant.append(clean(line))
            marker = AFFECTED.search(line)
            target = version.search(line, marker.end()) if version and marker else None
            if (target and IMPORTANT.search(line) and not UNCERTAIN.search(line)
                    and re.fullmatch(r"[\s:：`]*", line[marker.end():target.start()])):
                impact.append(clean(line))
        stamp = datetime.fromisoformat(published)
        now = datetime.now(timezone.utc)
        fresh = now - timedelta(days=14) <= stamp <= now + timedelta(minutes=5)
        priority = "silent"
        if watch["baseline"] and fresh:
            if impact and relevant and watch["urgent"]:
                priority = "urgent"
            elif relevant or impact:
                priority = "quiet"
        evidence = (impact or relevant or [""])[0]
        added = db.execute(
            """INSERT OR IGNORE INTO project_release(task,tag,title,evidence,url,priority,published)
               VALUES(?,?,?,?,?,?,?)""", (row["id"], tag, title, evidence, url, priority, published)
        )
        if added.rowcount and priority == "urgent":
            alerts.append((tag, url))
    db.execute("UPDATE project_watch SET baseline=1 WHERE task=?", (row["id"],))
    if not alerts:
        return None
    alerts.reverse()
    tag, _ = alerts[0]
    heading = f"{watch['project']}：{watch['repo'].split('/')[1]} {tag} 可能影响当前版本 {watch['installed']}"
    if len(alerts) > 1:
        heading += f"（共 {len(alerts)} 条）"
    # 原文只进入数据投影，消息使用固定文案与核心构造的来源。
    links = "\n".join(f"- [{tag} 官方发布说明]({url})" for tag, url in alerts)
    mid = message(db, "云仪", f"{heading}。发布说明提到该版本受影响，建议先核对再升级。\n\n{links}",
                  detail={"background_task": row["id"], "source": alerts[0][1], "run": run})
    return {"message": mid, "item": None, "text": heading[:200]}


def clean(value):
    return re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f]", " ", value)).strip()[:180]


# 英文字词和中文短语在本地做有限匹配；并不把用户原文或提取词传给来源。
_WORD = re.compile(r"[a-z][a-z0-9+#.]{1,30}", re.I | re.ASCII)
_HAN = re.compile(r"[\u3400-\u9fff]+")
_COMMON = {"ai", "the", "and", "with", "for", "new", "can", "from", "this", "how", "what",
           "www", "http", "https", "com", "cn", "org", "example", "blog", "news", "update", "release"}
_SPLIT_CN = re.compile(r"最近|请帮我|帮我|我想|想要|一下|分析|研究|这些|什么|一下|可以|如何|怎么|有没有|有哪些|这次|和|与|的|了|在|呢")
_BOUNDARY = re.compile(r"换.{0,3}(?:话题|主题)|聊点别的")


def _terms(text, *, lookup=False):
    latin = {w.strip(".").casefold() for w in _WORD.findall(text) if w.strip(".").casefold() not in _COMMON}
    words = [fragment for run in _HAN.findall(text) for fragment in _SPLIT_CN.split(run) if len(fragment) >= 2]
    if not lookup:
        return latin | set(words)
    return latin | {word[i:i+size] for word in words for size in range(2, 9) for i in range(len(word)-size+1)}


def _recent(messages, now):
    users = []
    for row in reversed(messages):
        if row["role"] != "用户":
            continue
        stamp = row.get("created")
        try:
            at = datetime.fromisoformat(stamp).replace(tzinfo=timezone.utc)
        except (ValueError, TypeError):
            continue
        if at < now - timedelta(days=4) or len(users) == 8:
            break
        users.append(row)
        if _BOUNDARY.search(row["body"]):
            break
    return users


def _interests(users):
    weights = {}
    for i, user in enumerate(users):
        for term in _terms(re.sub(r"https?://\S+", "", user["body"][:3000])):
            if 2 <= len(term) <= 28:
                weights[term] = weights.get(term, 0) + max(1, 7 - i)
    return sorted(weights.items(), key=lambda pair: (-pair[1], -len(pair[0]), pair[0]))[:35]


def _fingerprint(title):
    return re.sub(r"[\W_]+", "", title.casefold())


def _near_title(first, second):
    if _fingerprint(first) == _fingerprint(second):
        return True
    lexical = lambda title: set(re.findall(r"[a-z]{2,}|[0-9]+(?:\.[0-9]+)*", title.casefold())) - _COMMON
    left, right = lexical(first), lexical(second)
    if not left or not right:
        return False
    version = lambda tokens: {token for token in tokens if re.fullmatch(r"[0-9]+(?:\.[0-9]+)*", token)}
    return (version(left) == version(right) and len(left & right) >= 4
            and len(left & right) / len(left | right) >= 0.8)


def _key(title):
    return "change:" + hashlib.sha256(_fingerprint(title).encode()).hexdigest()[:24]


class Discovery:
    def __init__(self, background, feeds=None, fetch=None):
        self.background = background
        self.store = background.store
        self.feeds = FEEDS if feeds is None else feeds
        self.fetch = fetch_feed if fetch is None else fetch
        self.stopping = Event()
        self.feed_worker = None
        self.next_scan = 0

    def follow(self, project, repo, terms=None, installed="", urgent=False, source=None):
        if not self.background.trust.permits("background"):
            raise UserError("请先在对话中开启云仪的全局执行授权。")
        if not isinstance(project, str) or not PROJECT.fullmatch(project.strip()):
            raise UserError("请输入简短的项目名称。")
        if not isinstance(repo, str) or not REPO.fullmatch(repo) or repo.split("/")[1] in (".", ".."):
            raise UserError("请使用 GitHub 仓库名，例如 thesysdev/openui。")
        self._policy(installed, urgent)
        if terms is None:
            terms = next((list(keywords) for _, name, keywords in CATALOG if name.lower() == repo.lower()), [])
        if not isinstance(terms, list) or not 1 <= len(terms) <= 12 or not all(
            isinstance(word, str) and (word == "*" or 2 <= len(word.strip()) <= 40) for word in terms
        ):
            raise UserError("请提供 1 至 12 个要关注的关键词。")
        project, repo = project.strip(), repo.lower()
        if project.casefold() == "yunyi":
            project = "云仪"
        task_id = "release-" + hashlib.sha256(f"{project.casefold()}\0{repo}".encode()).hexdigest()[:22]
        with self.background.lock:
            with self.store.connect() as db:
                count = db.execute("SELECT COUNT(*) FROM project_watch").fetchone()[0]
                existing = db.execute("SELECT task FROM project_watch WHERE task=?", (task_id,)).fetchone()
                source = source if type(source) is int and db.execute(
                    "SELECT 1 FROM message WHERE id=? AND role='用户'", (source,),
                ).fetchone() else None
            if existing:
                current = self.background.get(task_id)
                if current["state"] == "启用":
                    return current
                return self.background.action(task_id, "resume", current["revision"])
            if count >= MAX_WATCHES:
                raise UserError("此版本最多登记 16 项发布关注。")
            folder = self.background.directory(task_id)
            if folder.resolve() != folder:
                raise UserError("关注目录不可用。")
            folder.mkdir(parents=True, exist_ok=True)
            script = folder / f"releases-{uuid4().hex[:8]}.ps1"
            with script.open("x", encoding="utf-8-sig") as out:
                out.write(collector(repo))
            def associate(db):
                db.execute("INSERT INTO project_watch(task,project,repo,terms,installed,urgent) VALUES(?,?,?,?,?,?)",
                           (task_id, project, repo, json.dumps([t.strip().casefold() for t in terms]), installed, int(urgent)))
                db.execute("UPDATE background_task SET due=? WHERE id=?", (datetime.now(timezone.utc).isoformat(), task_id))

            try:
                return self.background._save(
                    task_id, f"{project} · {repo.split('/')[1]} 发布", script.name,
                    {"kind": "interval", "seconds": 86400}, 35,
                    "notification" if urgent else "silent", None, source, associate=associate,
                )
            except Exception:
                script.unlink(missing_ok=True)
                raise

    @staticmethod
    def _policy(installed, urgent):
        if not isinstance(installed, str) or installed and not VERSION.fullmatch(installed):
            raise UserError("当前版本请填写完整版本号，例如 1.2.1。")
        if type(urgent) is not bool or urgent and not installed:
            raise UserError("主动提醒需要知道当前使用的版本。")

    def watch_context(self, db, messages):
        blocked = not self.background.trust.permits("background")
        watches = [dict(row) for row in db.execute(
            """SELECT w.task,w.project,w.repo,w.baseline,w.installed,w.urgent,t.state,t.revision,
                      (SELECT r.state FROM background_run r WHERE r.task=t.id ORDER BY r.rowid DESC LIMIT 1) AS last_run
               FROM project_watch w JOIN background_task t ON t.id=w.task ORDER BY w.rowid DESC"""
        )]
        users = [m for m in messages if m["role"] == "用户"][-12:]
        known = list(dict.fromkeys([w["project"] for w in watches] + ["云仪", "Yunyi"]))
        project = None
        for context in reversed(users):
            body = context["body"]
            if named := NAMED_PROJECT.search(body):
                if PROJECT.fullmatch(named[1]):
                    project = "云仪" if named[1].casefold() == "yunyi" else named[1]
                    break
            if "换个话题" in body or "聊点别的" in body:
                break
            projects = {"云仪" if name == "Yunyi" else name for name in known if name.casefold() in body.casefold()}
            if len(projects) == 1:
                project = projects.pop()
                break
        return {"watches": watches, "blocked": blocked, "project": project}

    def _candidate_signals(self, db, by_interest, project, now):
        rows = []
        if project:
            rows = [dict(row) for row in db.execute(
                """SELECT d.title,d.url,d.published,w.repo AS feed,w.project,d.tag
                   FROM project_release d JOIN project_watch w ON w.task=d.task
                   JOIN background_task t ON w.task=t.id
                   WHERE w.project=? COLLATE NOCASE AND t.state='启用' AND d.priority='quiet'
                     AND d.dismissed=0 AND d.published>=? ORDER BY d.published DESC LIMIT 12""",
                (project, (now - timedelta(days=14)).isoformat()),
            )]
        for row in db.execute(
            """SELECT * FROM discovery_signal WHERE published>=? ORDER BY published DESC,url ASC LIMIT 175""",
            ((now - FRESH).isoformat(),),
        ):
            searchable = _terms(row["title"] + " " + row["summary"], lookup=True)
            matches = [term for term, _ in by_interest if term in searchable]
            if not matches:
                continue
            rows.append({**row, "interest": matches[0]})
        return rows

    def snapshot(self, db, messages, *, historical=False, model_ready=True):
        if historical:
            return {"items": []}
        now = datetime.now(timezone.utc)
        users = _recent(messages, now)
        blocked = not self.background.trust.permits("background")
        project = self.watch_context(db, list(reversed(users)))["project"] if users and not blocked else None
        candidates = self._candidate_signals(db, _interests(users), project, now) if not blocked else []
        hidden = {row["id"] for row in db.execute(
            "SELECT id FROM discovery_dismissal WHERE until>?", (now.isoformat(),)
        )}
        items = []
        groups = []
        for row in candidates:
            if not _fingerprint(row["title"]):
                continue
            cluster = next((group for group in groups if any(
                other["url"] == row["url"] or _near_title(other["title"], row["title"])
                for other in group
            )), None)
            if cluster is None:
                groups.append([row])
            else:
                cluster.append(row)
        for group in groups:
            # 同一发现多处报道时只露出一条，忽略其中任何一条则不换来源重推。
            if any(_key(other["title"]) in hidden for other in group):
                continue
            row = group[0]
            key = _key(row["title"])
            if "project" in row:
                reason = f"你在跟进「{row['project']}」的项目更新。"
                draft = f"核对这次 {row['feed']} 更新对「{row['project']}」的实际影响。来源：{row['url']}"
            else:
                term = row["interest"]
                reason = f"与你最近聊到的「{term}」有关。"
                draft = f"请核对这个来源刚发布的变化，分析它和我最近聊到的「{term}」有什么关系。来源：{row['url']}"
            items.append({"id": key, "kind": "change", "title": row["title"], "reason": reason,
                          "draft": draft, "source": {"label": row["feed"], "url": row["url"], "time": row["published"]}})
            if len(items) == 2:
                break
        used = {row["id"] for row in db.execute("SELECT id FROM capability_use")}
        # 直接使用旧版真实产物/观察也算用过；不读取历史回答里模型自称做过的事。
        for row in db.execute("SELECT DISTINCT kind FROM resource WHERE source='assistant' AND kind IN ('web','document','code')"):
            used.add("web-artifact" if row["kind"] == "web" else "text-artifact")
        if db.execute("SELECT 1 FROM project_watch UNION ALL SELECT 1 FROM observation_event LIMIT 1").fetchone():
            used.add("observe")
        # 带有结构化观察的旧后台任务不等同于定时提醒。
        for row in db.execute("""SELECT m.body FROM background_task AS b JOIN message AS m ON m.id=b.source
                                 WHERE NOT EXISTS (SELECT 1 FROM project_watch AS w WHERE w.task=b.id)
                                 LIMIT 100"""):
            used.add(background_capability(row["body"]))
        ranked = []
        if model_ready:
            for id, (title, reason, draft, pattern, windows) in DISCOVERY_CAPABILITIES.items():
                key = f"capability:{id}"
                if id in used or key in hidden or (windows and os.name != "nt"):
                    continue
                if id in {"observe", "schedule"} and blocked:
                    continue
                for position, user in enumerate(users[:4]):
                    if re.search(pattern, user["body"], re.I):
                        ranked.append((position, key, {"id": key, "kind": "capability", "title": title,
                                                      "reason": reason, "draft": draft}))
                        break
        ranked.sort(key=lambda row: (row[0], row[1]))
        items.extend(row[2] for row in ranked[:3 - len(items)])
        return {"items": items}

    def dismiss(self, id):
        if not isinstance(id, str) or not re.fullmatch(r"(?:change:[a-f0-9]{24}|capability:[a-z-]{1,40})", id):
            raise UserError("推荐已变化，请重新打开。")
        if id.startswith("capability:") and id.split(":", 1)[1] not in DISCOVERY_CAPABILITIES:
            raise UserError("推荐已变化，请重新打开。")
        cutoff = (datetime.now(timezone.utc) + timedelta(days=14 if id.startswith("change:") else 7)).isoformat()
        with self.store.connect() as db:
            db.execute("INSERT INTO discovery_dismissal(id,until) VALUES (?,?) "
                       "ON CONFLICT(id) DO UPDATE SET until=excluded.until", (id, cutoff))
        self.background.emit("timeline", {})
        return {"saved": True}

    def tick(self):
        """同本机任务轮询启动有界的后台读操作，不阻塞任务执行或会话请求。"""
        if not self.background.trust.permits("background") or self.stopping.is_set():
            return
        stamp = monotonic()
        if stamp < self.next_scan or self.feed_worker and self.feed_worker.is_alive():
            return
        self.next_scan = stamp + 2
        with self.store.connect() as db:
            users = [dict(row) for row in db.execute(
                """SELECT role,body,created FROM message WHERE role='用户'
                   ORDER BY id DESC LIMIT 12"""
            )][::-1]
        if not _interests(_recent(users, datetime.now(timezone.utc))):
            return
        self.next_scan = stamp + 60 * 60
        revision = self.background.trust.snapshot()["revision"]
        self.feed_worker = Thread(target=self._scan, args=(revision,), daemon=True, name="discovery-feeds")
        self.feed_worker.start()

    def _scan(self, revision):
        now = datetime.now(timezone.utc)
        has_rows = False
        for feed in self.feeds:
            if self.stopping.is_set() or not self.background.trust.permits("background"):
                return
            try:
                rows = tuple(parse_feed(feed, self.fetch(feed.url), now))
            except (OSError, ValueError, ParseError):
                continue
            if self.stopping.is_set():
                return
            with self.store.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                if setting(db, TRUST_SETTING, {}).get("revision") != revision or self.stopping.is_set():
                    return
                db.executemany(
                    """INSERT INTO discovery_signal(url,feed,title,summary,published) VALUES (?,?,?,?,?)
                       ON CONFLICT(url) DO UPDATE SET title=excluded.title,summary=excluded.summary""",
                    rows,
                )
                db.execute("DELETE FROM discovery_signal WHERE published<?", ((now - FRESH).isoformat(),))
                db.execute("DELETE FROM discovery_dismissal WHERE until<=?", (now.isoformat(),))
            has_rows = has_rows or bool(rows)
        if has_rows and not self.stopping.is_set() and self.background.trust.permits("background"):
            self.background.emit("timeline", {})

    def close(self):
        self.stopping.set()
        if self.feed_worker:
            self.feed_worker.join(timeout=1)
