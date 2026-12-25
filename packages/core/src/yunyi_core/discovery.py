"""会话发现投影、只读动态信号和用户明确登记的发布观察。"""

import hashlib
import json
import os
import re
from datetime import datetime, timedelta, timezone
from threading import Event, Lock, Thread
from time import monotonic
from urllib.parse import quote, urlsplit
from xml.etree.ElementTree import ParseError
from uuid import uuid4

from .agent.capabilities import DISCOVERY_CAPABILITIES, background_capability, use_capability
from .discovery_feeds import FEEDS, FRESH, fetch_feed, parse_feed
from .discovery_value import (INTENT, INTEREST_LIFETIME, Focus, ValueRanking, article, current_focus,
                              diagnostic, dialogue_input, infer_intent, retained_interest, retry_delay)
from .discovery_explore import QUERY_POLICY, ExplorationFailed, public_url
from .errors import UserError
from .storage import message, save_setting, setting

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
INBOX = "discovery_inbox"
EXPLORATION = "discovery_exploration"
EMPTY_INTERVAL = timedelta(hours=2)
CAPABILITY_GRACE_SECONDS = 5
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


# 只在本机提取证据。普通孤立词（包括 first）不能成为兴趣主体。
_WORD = re.compile(r"(?<![a-z0-9])(?:[a-z][a-z0-9+#]*(?:[./_-][a-z0-9][a-z0-9+#]*)*)(?![a-z0-9])", re.I | re.ASCII)
_HAN = re.compile(r"[\u3400-\u9fff]+")
_MIXED = re.compile(r"([\u3400-\u9fff]{2,16})\s*([A-Z][A-Z0-9]{1,7})(?![a-zA-Z0-9])")
_COMMON = set("""
ai the and with for can from this that how what who which where when why then than
are was were not all some your our their into over about very more less many
first second third last next one two new recently today current latest
start finish complete continue check help review please this updated update updates
version release releases change changes source links official blog news info example
test tests testing other project projects process file files using use used
www http https com cn org local localhost
""".split())
_SPLIT_CN = re.compile(
    r"最近|请帮我|帮我|我想|想要|一下|分析|研究|这些|什么|可以|如何|怎么|有没有|有哪些|"
    r"这次|变化|相关|更新|进展|关注|讨论|搜索|查询|发布|新话题|不聊|和|与|的|了|在|呢"
)
_COMMON_CN = {"详细说明", "需要注意", "项目版本", "改了什么", "完整代码", "当前目录", "最近进展", "操作步骤", "实际影响", "情况怎么样"}
_BOUNDARY = re.compile(r"换.{0,3}(?:话题|主题)|聊点别的")
_EXPLICIT_SUBJECT = re.compile(r"(?:关注|研究|接入|使用|分析|项目|框架|工具|库)[\s：:]*[「《“\"]([^」》”\"]{2,36})[」》”\"]")
_FOCUS_BEFORE = re.compile(r"(?:分析|研究|查看|看看|了解|关注|接入|使用|比较|正在做)\s*$")
_IGNORE = re.compile(r"```.*?```|https?://[^\s<>]+|(?<!\w)[a-zA-Z]:[\\/][^\s<>]+|\r", re.S)


def _word_matches(text):
    return [m for m in _WORD.finditer(text) if len(m[0]) <= 36]


def _specific_identifier(word):
    return (
        bool(re.search(r"[a-z][A-Z]|[a-z][0-9]|[a-z][+#]|[a-z][./_][a-z]", word))
        or word.isalpha() and word.isascii() and word.isupper() and 3 <= len(word) <= 12
    )


def _key_phrase(value):
    return " ".join(value.casefold().split())


def _topic_candidates(text):
    # 不把 URL、路径、代码内容或引文中的格式字符当作用户主题。
    text = _IGNORE.sub(" ", text[:3000])
    topics = {}
    for m in _EXPLICIT_SUBJECT.finditer(text):
        label = m[1].strip()
        key = _key_phrase(label)
        if (key and key not in _COMMON and key not in _COMMON_CN and
                (re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9+#./ _-]{2,35}", label) or _HAN.fullmatch(label))):
            topics[key] = (label, 4)
    words = _word_matches(text)
    for i, m in enumerate(words):
        word = m[0]
        key = word.casefold()
        if key in _COMMON:
            continue
        if _specific_identifier(word) or (
            len(word) >= 4 and word.istitle() and _FOCUS_BEFORE.search(text[max(0, m.start() - 14):m.start()])
        ):
            topics.setdefault(key, (word, 3))
        if i + 1 < len(words):
            following = words[i + 1]
            next_word = following[0]
            if (next_word.casefold() not in _COMMON and len(word) + len(next_word) >= 8
                    and re.fullmatch(r"[ \t-]+", text[m.end():following.start()])):
                label = text[m.start():following.end()]
                topics[_key_phrase(label)] = (label, 4)
    for m in _MIXED.finditer(text):
        label = _SPLIT_CN.split(m[1])[-1]
        if len(label) >= 2:
            label += " " + m[2]
            topics[_key_phrase(label)] = (label, 4)
    # 短中文实体允许进入召回，并不单独满足无模型入栏条件。
    for run in _HAN.findall(text):
        for label in _SPLIT_CN.split(run):
            if 2 <= len(label) <= 18 and label not in _COMMON_CN:
                topics.setdefault(label, (label, 3))
    # 限制每轮主题数，长文本也不会占用实时消息投影。
    return dict(sorted(topics.items(), key=lambda entry: -entry[1][1])[:16])


def _interests(users):
    # 每条用户消息单独留证，不从多轮闲聊拼凑一个不存在的兴趣。
    return [topics for user in users if (topics := _topic_candidates(user["body"]))]


def _article_topics(text, interests):
    tokens = {m[0] for m in _word_matches(text)}
    folded_tokens = {word.casefold() for word in tokens}
    text = _key_phrase(text)
    result = set()
    for topic, spellings in interests.items():
        if _HAN.fullmatch(topic):
            found = topic in text
        elif " " in topic:
            pattern = re.escape(topic).replace(r"\ ", r"\s*" if _HAN.match(topic) else " ")
            found = bool(re.search(r"(?<![a-z0-9])" + pattern + r"(?![a-z0-9])", text))
        else:
            # 例如 PLAN 和标题里的普通 Plan 不是同一项技术。
            found = topic in folded_tokens if any(not word.isalpha() or not word.isupper() for word in spellings) else bool(tokens & spellings)
        if found:
            result.add(topic)
    return result


def _matching_subject(title, summary, turns):
    keys = {}
    for turn in turns:
        for key, (label, _) in turn.items():
            keys.setdefault(key, set()).add(label)
    in_title = _article_topics(title, keys)
    in_summary = None
    for turn in turns:
        exact = in_title & turn.keys()
        if exact:
            return max((turn[key] for key in exact), key=lambda item: (item[1], len(item[0]), item[0]))[0]
        # 简介可能只是顺带提及。没有标题证据时，至少两个同轮、互不包含的主体才足够。
        if in_summary is None:
            in_summary = _article_topics(summary, keys)
        matched = in_summary & turn.keys()
        independent = [key for key in matched if not any(key in other for other in matched if key != other)]
        if len(independent) >= 2:
            return max((turn[key] for key in independent), key=lambda item: (item[1], len(item[0]), item[0]))[0]
    return None


# A local recommendation needs a concrete change and two distinct anchors
# from the same task/goal. A project name alone is only a recall hint.
_CHANGE_EVIDENCE = re.compile(
    r"\b(?:fix(?:es|ed)?|resolv(?:es|ed)|adds?|introduc(?:es|ed)|restor(?:es|ed)|"
    r"prevent(?:s|ed)?|supports?|changes?|releases?|ships?|compatibility|regression|benchmarks?)\b"
    r"|修复|解决|新增|引入|恢复|防止|支持|兼容|回归|基准|实测|暂缓",
    re.I,
)


def _local_relevance(row, turns):
    title, summary = row["title"], row["summary"]
    if len(summary) < 12 or not _CHANGE_EVIDENCE.search(summary):
        return False
    for turn in turns:
        names = {key: {label} for key, (label, _) in turn.items()}
        headed = _article_topics(title, names)
        explained = _article_topics(summary, names)
        if any(a != b and a not in b and b not in a for a in headed for b in explained):
            return True
    return False


def _recent(messages, now, *, local_boundary=True):
    users = []
    for row in reversed(messages):
        detail = row.get("detail")
        if row["role"] != "用户" or (isinstance(detail, dict) and detail.get("local_reminder")):
            continue
        stamp = row.get("created")
        try:
            at = datetime.fromisoformat(stamp).replace(tzinfo=timezone.utc)
        except (ValueError, TypeError):
            continue
        if at < now - timedelta(days=4) or len(users) == 8:
            break
        users.append(row)
        if local_boundary and _BOUNDARY.search(row["body"]):
            break
    return users


def _fingerprint(title):
    return re.sub(r"[\W_]+", "", title.casefold())


_RELEASE_TITLE = re.compile(
    r"^(?P<product>[a-z][a-z0-9+#.-]*(?: [a-z][a-z0-9+#.-]*){0,2}?) "
    r"(?:version )?v?(?P<version>\d+(?:\.\d+){1,3}(?:[-+][a-z0-9]+(?:[.-][a-z0-9]+)*)?)"
    r"(?:\s*[:—–-]\s*|\s+)(?:release(?:d)?|ships?|launch(?:es|ed)?|arrives|"
    r"(?:is )?(?:now )?available|is out)\b",
    re.I | re.ASCII,
)


def _release_identity(title):
    # 只对标题明确宣告的产品版本做跨来源识别。包含版本号的教程、比较和评论仍各自独立。
    match = _RELEASE_TITLE.match(" ".join(title.split()))
    return (match["product"].casefold(), match["version"].casefold()) if match else None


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


def _same_visible_change(item, other):
    same_url = item["source"]["url"] == other.get("source", {}).get("url")
    if same_url:
        release = _release_identity(item["title"])
        previous = _release_identity(other["title"])
        if release and previous and release[0] == previous[0] and release[1] != previous[1]:
            # A stable release-notes page can announce multiple distinct
            # versions. Keep the pinned version and surface the newer one.
            return False
    return same_url or _near_title(item["title"], other["title"])


def _key(title, release=None):
    identity = "\0".join(("release", *release)) if release else _fingerprint(title)
    return "change:" + hashlib.sha256(identity.encode()).hexdigest()[:24]


def _url_key(url):
    return "url:" + hashlib.sha256(url.encode()).hexdigest()[:24]


def _batch(row):
    return row["project_id"], row["batch_id"]


def _signal_key(row):
    project, batch = _batch(row) if "project_id" in row.keys() else (None, None)
    if project and batch:
        identity = "\0".join(("batch", project, batch, _fingerprint(row["title"])))
        return "change:" + hashlib.sha256(identity.encode()).hexdigest()[:24]
    return _key(row["title"], _release_identity(row["title"]))


class Discovery:
    def __init__(self, background, feeds=None, fetch=None, *, value_answer=None, intent_answer=None, explore=None):
        self.background = background
        self.store = background.store
        self.feeds = FEEDS if feeds is None else feeds
        self.fetch = fetch_feed if fetch is None else fetch
        self.stopping = Event()
        self.worker_lock = Lock()
        self.feed_worker = None
        self.next_scan = 0
        self.next_check = 0
        self.inbox_lock = Lock()
        self.capability_grace = None
        self.explore, self.intent_answer = explore, intent_answer or value_answer
        self.ranking = ValueRanking(value_answer, self._ranking_input, background.emit,
                                    self._explore if explore else None, prepare=self._prepare_focus) if value_answer else None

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
                use_capability(db, "observe")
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

    @staticmethod
    def _public_signals(db, now):
        return [dict(row) for row in db.execute(
            """SELECT * FROM discovery_signal WHERE published>=? ORDER BY published DESC,url ASC LIMIT 175""",
            ((now - FRESH).isoformat(),),
        )]

    def _explicit_signals(self, db, interests, project, now):
        # 显式登记的关注和有结构化范围的批次提醒不属于普通新闻推荐。
        found = []
        if project:
            found = [dict(row) for row in db.execute(
                """SELECT d.title,d.url,d.published,w.repo AS feed,w.project,d.tag
                   FROM project_release d JOIN project_watch w ON w.task=d.task
                   JOIN background_task t ON w.task=t.id
                   WHERE w.project=? COLLATE NOCASE AND t.state='启用' AND d.priority='quiet'
                     AND d.dismissed=0 AND d.published>=? ORDER BY d.published DESC LIMIT 12""",
                (project, (now - timedelta(days=14)).isoformat(),),
            )]
        for row in self._public_signals(db, now):
            if _batch(row)[0] and (subject := _matching_subject(row["title"], row["summary"], interests)):
                found.append({**row, "interest": subject})
        return found

    @staticmethod
    def _groups(candidates):
        groups = []
        title_groups = []
        releases = {}
        for row in candidates:
            if not _fingerprint(row["title"]):
                continue
            identity = _batch(row) if "project_id" in row else (None, None)
            if (release := _release_identity(row["title"])) and not identity[0]:
                if release not in releases:
                    releases[release] = []
                    groups.append(releases[release])
                releases[release].append(row)
                continue
            cluster = next((group for group in title_groups if any(
                (other["url"] == row["url"] or _near_title(other["title"], row["title"]))
                and (identity == (_batch(other) if "project_id" in other else (None, None)))
                for other in group
            )), None)
            if cluster is None:
                cluster = [row]
                groups.append(cluster)
                title_groups.append(cluster)
            else:
                cluster.append(row)
        return groups

    @staticmethod
    def _visible_group(group, hidden):
        return not any(_signal_key(row) in hidden or
                       (not ("project_id" in row and row["project_id"]) and _key(row["title"]) in hidden)
                       for row in group)

    @staticmethod
    def _batch_scope(focus):
        # Stable across restart and provider changes, but never crosses tasks.
        return "pending:" + hashlib.sha256(json.dumps(
            [focus.goal, focus.task], ensure_ascii=False
        ).encode()).hexdigest() + ":"

    def _selection(self, focus, users):
        if focus:
            return _interests([{"body": text} for text in (focus.goal, focus.task) if text]), self._batch_scope(focus)
        interests = _interests(users)
        # 近期兴趣只供本地筛选，不构造模型上下文，也不拼接不同话题的证据。
        stable = json.dumps(interests, ensure_ascii=False, sort_keys=True)
        return interests, "recent:" + hashlib.sha256(stable.encode()).hexdigest() + ":"

    def _value_rows(self, db, focus, hidden, now, *, include_groups=False, users=()):
        interests, scope = self._selection(focus, users)
        if not interests and not (focus and focus.model):
            return []
        raw = [{**row, "interest": _matching_subject(row["title"], row["summary"], interests),
                "local_value": _local_relevance(row, interests)}
               for row in self._public_signals(db, now) if not _batch(row)[0]]
        groups = [group for group in self._groups(raw)
                  if self._visible_group(group, hidden) and not any(
                      scope + key in hidden for row in group for key in (_signal_key(row), _key(row["title"]))
                  )]
        if include_groups:
            return groups
        direct, feeds = [], {}
        for group in groups:
            row = next((row for row in group if row["local_value"]),
                       next((row for row in group if row["interest"]), group[0]))
            item = _signal_key(row), row, group
            if row["interest"]:
                direct.append(item)
            else:
                feeds.setdefault(row["feed"], []).append(item)
        # 按来源轮转取样；不给发布频率高的来源占满探索位。
        exploratory = []
        for index in range(20):
            for items in feeds.values():
                if index < len(items):
                    exploratory.append(items[index])
                if len(exploratory) == 20:
                    break
            if len(exploratory) == 20:
                break
        return [(key, row) for key, row, _ in direct[:20] + exploratory]

    def _ranking_input(self):
        with self.store.connect() as db:
            now = self.now()
            users = _recent([dict(row) for row in db.execute(
                "SELECT id,role,body,created FROM message WHERE role='用户'"
                " AND json_extract(detail,'$.memory_capacity_audit') IS NULL"
                " AND json_extract(detail,'$.local_reminder') IS NULL ORDER BY id DESC LIMIT 24"
            )][::-1], now)
            focus = self._current_exploration_focus(db)
            if not focus or not focus.model:
                return None, []
            hidden = {row["id"] for row in db.execute(
                "SELECT id FROM discovery_dismissal WHERE until>?", (now.isoformat(),)
            )}
            return focus, [article(key, row) for key, row in self._candidate_pool(db, focus, hidden, now, users)]

    def _dialogue(self, db):
        return _recent([dict(row) for row in db.execute(
            "SELECT id,role,body,created FROM message WHERE role='用户'"
            " AND json_extract(detail,'$.memory_capacity_audit') IS NULL"
            " AND json_extract(detail,'$.local_reminder') IS NULL ORDER BY id DESC LIMIT 8"
        )][::-1], self.now(), local_boundary=False)

    def _current_exploration_focus(self, db):
        return current_focus(db, dialogue_input(db, self._dialogue(db)), self.now())

    def _prepare_focus(self):
        with self.store.connect() as db:
            users = self._dialogue(db)
            key, goal, fixed, model, revision = dialogue_input(db, users)
            previous = setting(db, INTENT, {})
        if not model or key[0] <= key[1] or self.stopping.is_set():
            return
        if previous.get("key") == key and (not previous.get("retry") or not self._is_retry_due(previous["retry"])):
            return
        previous_key = previous.get("key", [])
        prior = (previous.get("task", "") if previous_key[1:] == key[1:]
                 and any(row["id"] == previous_key[0] for row in users[1:]) else "")
        request = Focus(goal.get("text", ""), "", (key[1], key[0]), model, revision)

        def current():
            if self.stopping.is_set():
                return False
            with self.store.connect() as db:
                return dialogue_input(db, self._dialogue(db))[0] == key

        now = self.now()
        interest = retained_interest(previous, now) if previous_key[1:] == key[1:] else ""
        try:
            task, found, action = infer_intent(self.intent_answer, users, prior, interest, request, current)
            outcome = {"key": key, "task": task,
                       "version": previous["version"] if task and task == prior else key[0]}
            if action == "pause":
                outcome["paused"] = True
            if action == "clear":
                interest = ""
            if found and found != interest:
                outcome.update(interest=found, interest_until=(now + INTEREST_LIFETIME).isoformat())
            elif interest:
                outcome.update(interest=interest, interest_until=previous["interest_until"])
        except (UserError, OSError, ValueError, TimeoutError) as exc:
            diagnostic("intent", type(exc).__name__)
            outcome = {"key": key, "task": "", "version": key[0], "paused": True,
                       "retry": self._failure(previous.get("retry") if previous_key == key else None,
                                              type(exc).__name__)}
            if interest:
                outcome.update(interest=interest, interest_until=previous["interest_until"])
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if self.stopping.is_set() or dialogue_input(db, self._dialogue(db))[0] != key:
                return
            save_setting(db, INTENT, outcome)
        self.background.emit("timeline", {})

    @staticmethod
    def _exploration_basis(focus):
        return hashlib.sha256(json.dumps((QUERY_POLICY, *focus.cache_basis), ensure_ascii=False).encode()).hexdigest()

    def _is_retry_due(self, retry):
        return bool(retry and retry["at"] <= self.now().isoformat())

    def _failure(self, prior, reason, retry_after=0):
        attempt = (prior or {}).get("attempt", 0) + 1
        return {"reason": reason, "attempt": attempt,
                "at": (self.now() + timedelta(seconds=max(retry_delay(attempt), retry_after))).isoformat()}

    def _search_pending(self, db, focus):
        if not self.explore or not self.ranking or not focus or not focus.model:
            return False
        entry = setting(db, EXPLORATION, {}).get(self._exploration_basis(focus), {})
        # 未知的旧空结果不是成功。失败不阻塞订阅池的同轮排序。
        return entry.get("status") not in ("evidence", "empty", "blocked", "failed")

    def _explore(self, focus):
        basis = self._exploration_basis(focus)

        def current():
            if self.stopping.is_set():
                return False
            with self.store.connect() as db:
                return self._current_exploration_focus(db) == focus

        with self.store.connect() as db:
            if self._current_exploration_focus(db) != focus:
                return
            entry = setting(db, EXPLORATION, {}).get(basis, {})
            if entry.get("status") in ("evidence", "empty", "blocked") or entry.get("retry") and not self._is_retry_due(entry["retry"]):
                return
            sources = [dict(row) for row in self._public_signals(db, self.now()) if not _batch(row)[0]][:80]
            public = [{**article("", row), "url": row["url"]} for row in sources]
        try:
            rows = self.explore(focus, public, current)
            result = {"basis": basis, "found": self.now().isoformat(), "rows": rows,
                      "status": "evidence" if rows else "empty"}
        except (ExplorationFailed, UserError, OSError, ValueError, TimeoutError) as exc:
            reason = exc.reason if isinstance(exc, ExplorationFailed) else type(exc).__name__
            if reason == "query-blocked":
                result = {"basis": basis, "rows": [], "status": "blocked", "reason": reason}
            else:
                result = {"basis": basis, "rows": [], "status": "failed",
                          "retry": self._failure(entry.get("retry"), reason,
                                                 exc.retry_after if isinstance(exc, ExplorationFailed) else 0)}
        with self.inbox_lock, self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if self.stopping.is_set() or self._current_exploration_focus(db) != focus:
                return
            state = setting(db, EXPLORATION, {})
            state.pop(basis, None)
            state[basis] = result
            save_setting(db, EXPLORATION, dict(list(state.items())[-32:]))
        if result["status"] in ("blocked", "failed"):
            diagnostic("exploration", reason)
        return True

    def _explored_rows(self, db, focus, hidden, now):
        if not focus or not focus.model:
            return []
        entry = setting(db, EXPLORATION, {}).get(self._exploration_basis(focus), {})
        stamp = entry.get("found", "")
        if stamp <= (now - timedelta(days=2)).isoformat():
            return []
        rows = []
        scope = self._batch_scope(focus)
        for found in entry["rows"]:
            url = public_url(found.get("url"))
            title, evidence = found.get("title"), found.get("evidence")
            if not url or not isinstance(title, str) or not isinstance(evidence, str) or not 8 <= len(evidence) <= 140:
                continue
            row = {"url": url, "title": title[:140], "summary": evidence,
                   "feed": urlsplit(url).hostname, "published": None, "local_value": False}
            if found.get("evidence_kind") == "official-data":
                row["evidence_kind"] = "official-data"
            id = _signal_key(row)
            if id not in hidden and _key(row["title"]) not in hidden and _url_key(url) not in hidden and scope + id not in hidden:
                rows.append(row)
        return rows

    def _candidate_pool(self, db, focus, hidden, now, users):
        subscriptions = [row for _, row in self._value_rows(db, focus, hidden, now, users=users)]
        explored = self._explored_rows(db, focus, hidden, now)
        # Favor verified excerpts over a weaker duplicate abstract, never the display
        # order of a channel. Unmatched subscription candidates keep their reserved seats.
        groups = self._groups([*explored, *subscriptions])
        return [(_signal_key(group[0]), group[0]) for group in groups
                if self._visible_group(group, hidden)][:48]

    @staticmethod
    def now():
        return datetime.now(timezone.utc)

    def _pending_ids(self, db, messages, now):
        users = _recent(messages, now)
        focus = self._current_exploration_focus(db)
        if not focus and setting(db, "model"):
            users = users[:1]
        hidden = {row["id"] for row in db.execute(
            "SELECT id FROM discovery_dismissal WHERE until>?", (now.isoformat(),)
        )}
        _, scope = self._selection(focus, users)
        groups = self._value_rows(db, focus, hidden, now, include_groups=True, users=users)
        return sorted({scope + key for group in groups for row in group
                       for key in (_signal_key(row), _key(row["title"]))})

    def changed(self):
        if self.ranking:
            self.ranking.dirty.set()

    def snapshot(self, db, messages, *, historical=False, model_ready=True):
        if historical:
            return {"items": []}
        inbox = setting(db, INBOX, {})
        shown = inbox.get("items", [])
        if shown:
            # 已展示的不换位。逐条忽略后的空位由共同候选池补齐。
            slots = min(inbox.get("vacancies", 3 - len(shown)), 3 - len(shown))
            if not slots:
                return {"items": shown}
            now = self.now()
            candidates = [item for item in self._candidates(db, messages, now, model_ready=model_ready)
                          if item["kind"] == "change"]
            known = {item["id"] for item in shown}
            additions = []
            for item in candidates:
                if len(additions) >= slots:
                    break
                if item["id"] not in known and not any(
                    _same_visible_change(item, old) for old in (*shown, *additions)
                ):
                    additions.append(item)
            if additions:
                shown = shown + additions
                save_setting(db, INBOX, {**inbox, "items": shown, "vacancies": slots - len(additions),
                                         "batch": list(dict.fromkeys([*inbox.get("batch", []),
                                                                      *(x["id"] for x in additions)]))})
            return {"items": shown}
        now = self.now()
        candidates = self._candidates(db, messages, now, model_ready=model_ready)
        items = [item for item in candidates if item["kind"] == "change"][:3]
        suggestions = [item for item in candidates if item["kind"] == "capability"]
        if not items and suggestions and self.feeds:
            # 给并行采集、排序短暂先机，避免一条快速提示长期挡住相关资讯。
            if self.capability_grace is None:
                self.capability_grace = monotonic() + CAPABILITY_GRACE_SECONDS
            if monotonic() < self.capability_grace:
                return {"items": []}
        items += suggestions[:3 - len(items)]
        if items:
            self.capability_grace = None
            save_setting(db, INBOX, {"items": items, "pending": self._pending_ids(db, messages, now),
                                     "batch": [item["id"] for item in candidates]})
        return {"items": items}

    @staticmethod
    def _publication(row):
        return datetime.fromisoformat(row["published"]) if row.get("published") else None

    def _candidates(self, db, messages, now, *, model_ready):
        users = _recent(messages, now)
        blocked = not self.background.trust.permits("background")
        project = self.watch_context(db, list(reversed(users)))["project"] if users and not blocked else None

        hidden = {row["id"] for row in db.execute(
            "SELECT id FROM discovery_dismissal WHERE until>?", (now.isoformat(),)
        )}
        context = dialogue_input(db, self._dialogue(db))
        focus = current_focus(db, context, now)
        key, _, _, model, _ = context
        intent_pending = (model_ready and self.intent_answer and model and key[0] > key[1]
                          and setting(db, INTENT, {}).get("key") != key)
        selected = self._candidate_pool(db, focus, hidden, now, users)
        ranking = self.ranking if focus and focus.model and model_ready else None
        records = {id: article(id, row) for id, row in selected}
        awaiting = ranking and (self._search_pending(db, focus) or ranking.pending(focus, list(records.values())))
        if awaiting or intent_pending:
            selected = []
        by_value = ranking.projection(focus, list(records.values())) if ranking and not awaiting else {}
        for key, row in selected:
            if row["local_value"] and (not ranking or ranking.allows_local(focus, records[key])):
                point = row["summary"][:88].strip().rstrip("。.!！")
                by_value.setdefault(key, (2, "可核对这项变化是否解决此前关注的问题。", point))
        candidates = [row for key, row in selected if key in by_value]
        candidates.extend(self._explicit_signals(db, _interests(users), project, now) if not blocked else [])
        candidates.sort(key=lambda row: (
            -by_value.get(_signal_key(row), (2, "", ""))[0],
            -(date.timestamp() if (date := self._publication(row)) else 0),
            _signal_key(row),
        ))
        items = []
        seen_urls = set()
        for group in self._groups(candidates):
            if not self._visible_group(group, hidden):
                continue
            row = group[0]
            release = _release_identity(row["title"])
            url_key = _url_key(row["url"])
            # A release notes URL may legitimately be reused by a distinct version.
            if not release and (url_key in hidden or url_key in seen_urls):
                continue
            seen_urls.add(url_key)
            key = _signal_key(row)
            publication = self._publication(row)
            item = {"id": key, "kind": "change", "title": row["title"],
                    "source": {"label": row["feed"], "url": row["url"]}}
            if publication:
                item["source"]["time"] = row["published"]
            else:
                item["finding"] = "new_discovery"
            if key in by_value:
                _, reason, evidence = by_value[key]
                prompt = "请核实这次变化及对当前任务的影响" if publication else "请核实这份资料怎样帮我推进当前任务"
                item.update(reason=reason, evidence=evidence,
                            draft=f"{prompt}，重点围绕：{reason} 来源：{row['url']}")
            elif "project" in row:
                item.update(reason=f"你在跟进「{row['project']}」的项目更新。",
                            draft=f"核对这次 {row['feed']} 更新对「{row['project']}」的实际影响。来源：{row['url']}")
            elif _batch(row)[0]:
                item.update(reason=f"你最近聊过「{row['interest']}」，这条消息也涉及它。",
                            draft=f"请核实这条消息的具体变化及影响。来源：{row['url']}")
            else:
                continue
            items.append(item)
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
        if model_ready and not awaiting and not intent_pending:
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
        items.extend(row[2] for row in ranked)
        return items

    def batch_reminders(self, db, snapshots, *, historical=False):
        """Project fresh signals into complete CSV views, never into stored results."""
        enabled = not historical and self.background.trust.permits("background")
        targets = {}
        for snapshot in snapshots:
            if snapshot.get("domain") != "csv":
                continue
            refs = snapshot.get("state", {}).pop("batchRefs", ())
            if enabled and snapshot["status"] in {"complete", "partial"}:
                for ref in refs:
                    targets.setdefault(tuple(ref), []).append(snapshot)
        if not targets:
            return
        now = datetime.now(timezone.utc)
        hidden = {row[0] for row in db.execute("SELECT id FROM discovery_dismissal WHERE until>?", (now.isoformat(),))}
        seen = set()
        for row in db.execute(
            """SELECT * FROM discovery_signal WHERE project_id IS NOT NULL AND batch_id IS NOT NULL
               AND published>=? ORDER BY published DESC, url""", ((now - FRESH).isoformat(),),
        ):
            key = _signal_key(row)
            if key in seen or key in hidden:
                continue
            seen.add(key)
            for snapshot in targets.get(_batch(row), ()):
                reminders = snapshot.setdefault("batchReminders", [])
                if len(reminders) < 5:
                    reminders.append({
                        "id": key, "title": row["title"], "projectId": row["project_id"], "batchId": row["batch_id"],
                        "source": {"label": row["feed"], "url": row["url"], "time": row["published"]},
                    })

    def _dismiss_aliases(self, db, item, now):
        # Suppress already known duplicates of the same event across channels;
        # a different release version is not an alias even if it reuses a URL.
        focus = self._current_exploration_focus(db)
        ordinary = [row for row in self._public_signals(db, now) if not _batch(row)[0]]
        variants = self._groups([*self._explored_rows(db, focus, set(), now), *ordinary])
        url = item.get("source", {}).get("url")
        release = _release_identity(item["title"])
        identity = _key(item["title"], release)
        for group in variants:
            if any(_signal_key(row) == item["id"] or _signal_key(row) == identity
                   or (not release and not _release_identity(row["title"]) and row["url"] == url)
                   for row in group):
                return {_signal_key(row) for row in group}
        return set()

    def process_research(self, db, id, text):
        item = next((item for item in setting(db, INBOX, {}).get("items", ())
                     if item["id"] == id and item["kind"] == "change"), None)
        if item is None:
            return
        url = (item.get("source") or {}).get("url")
        if text.strip() == item["draft"].strip() or (url and url in text):
            # Reuse the same seen-event/alias suppression and vacancy policy.
            # The user's actual research request remains in conversation history.
            self.dismiss(db, id)

    def dismiss(self, db, id=None, *, all=False):
        now = self.now()
        inbox = setting(db, INBOX, {})
        shown = inbox.get("items", [])
        ids = inbox.get("batch", []) if all else [id]
        rows = []
        for id in dict.fromkeys(ids):
            if not isinstance(id, str) or not re.fullmatch(r"(?:change:[a-f0-9]{24}|capability:[a-z-]{1,40})", id):
                raise UserError("这条发现已变化。")
            if id.startswith("capability:") and id.split(":", 1)[1] not in DISCOVERY_CAPABILITIES:
                raise UserError("这条发现已变化。")
            cutoff = (now + timedelta(days=14 if id.startswith("change:") else 7)).isoformat()
            rows.append((id, cutoff))
        dismissed = set(ids)
        for item in shown:
            if item["id"] in dismissed and item["kind"] == "change":
                rows.append((_key(item["title"]), (now + FRESH).isoformat()))
                rows.extend((key, (now + FRESH).isoformat()) for key in self._dismiss_aliases(db, item, now))
                if (url := item.get("source", {}).get("url")) and not _release_identity(item["title"]):
                    rows.append((_url_key(url), (now + timedelta(days=14)).isoformat()))
        if all:
            rows.extend((key, (now + FRESH).isoformat()) for key in inbox.get("pending", ()))
        db.executemany("INSERT INTO discovery_dismissal(id,until) VALUES (?,?) "
                       "ON CONFLICT(id) DO UPDATE SET until=max(until,excluded.until)", rows)
        remaining = [item for item in shown if item["id"] not in dismissed]
        if shown and not remaining:
            self.capability_grace = None
            save_setting(db, INBOX, {"due": (now + EMPTY_INTERVAL).isoformat()})
        elif remaining and len(remaining) != len(shown):
            save_setting(db, INBOX, {**inbox, "items": remaining,
                                     "vacancies": inbox.get("vacancies", 0) + len(shown) - len(remaining)})

    def _wake_retry(self, db):
        if not self.ranking or self.ranking.worker and self.ranking.worker.is_alive():
            return
        intent = setting(db, INTENT, {})
        if self._is_retry_due(intent.get("retry")):
            if intent["key"] == dialogue_input(db, self._dialogue(db))[0]:
                self.changed()
                return
        state = setting(db, EXPLORATION, {})
        if any(self._is_retry_due(entry.get("retry")) for entry in state.values()):
            focus = self._current_exploration_focus(db)
            if focus and self._is_retry_due(state.get(self._exploration_basis(focus), {}).get("retry")):
                self.changed()

    def tick(self):
        """同本机任务轮询启动有界的后台读操作，不阻塞任务执行或会话请求。"""
        if self.stopping.is_set():
            return
        stamp = monotonic()
        with self.inbox_lock:
            grace_elapsed = bool(self.capability_grace and self.capability_grace <= stamp)
            if grace_elapsed:
                self.capability_grace = 0
        if grace_elapsed:
            self.background.emit("timeline", {})
        if stamp < self.next_check or self.feed_worker and self.feed_worker.is_alive():
            return
        self.next_check = stamp + 2
        now = self.now()
        with self.inbox_lock, self.store.connect() as db:
            self._wake_retry(db)
            inbox = setting(db, INBOX, {})
            due = inbox.get("due")
            forced = not inbox.get("items") and bool(due and due <= now.isoformat())
            if not inbox.get("items") and not due:
                save_setting(db, INBOX, {"due": (now + EMPTY_INTERVAL).isoformat()})
            if not forced:
                if stamp < self.next_scan:
                    return
                users = _recent([dict(row) for row in db.execute(
                    "SELECT id,role,body,created FROM message WHERE role='用户'"
                    " AND json_extract(detail,'$.memory_capacity_audit') IS NULL"
                    " AND json_extract(detail,'$.local_reminder') IS NULL ORDER BY id DESC LIMIT 24"
                )][::-1], now)
                if not self._current_exploration_focus(db) and not _interests(users):
                    return
        self.next_scan = stamp + 60 * 60
        with self.worker_lock:
            if self.stopping.is_set():
                return
            self.feed_worker = Thread(target=self._scan, args=(due if forced else None,),
                                      daemon=True, name="discovery-feeds")
            self.feed_worker.start()

    def _scan(self, due=None):
        now = self.now()
        has_rows = False
        ranking_changed = False
        completed = not self.feeds
        for feed in self.feeds:
            if self.stopping.is_set():
                return
            try:
                rows = tuple(parse_feed(feed, self.fetch(feed.url), now))
            except (OSError, ValueError, ParseError):
                continue
            completed = True  # 合法的空订阅与读取失败是两种结果。
            if self.stopping.is_set():
                return
            with self.store.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                if self.stopping.is_set():
                    return
                for url, label, title, summary, published, identity in rows:
                    project, batch = identity or (None, None)
                    old = db.execute(
                        "SELECT title,summary,published,project_id,batch_id FROM discovery_signal WHERE url=?", (url,),
                    ).fetchone()
                    refresh_date = False
                    if old and (_batch(old) != (project, batch) or (
                        (release := _release_identity(title)) and (previous := _release_identity(old["title"]))
                        and previous != release
                    )):
                        # A replacement identity must be a strictly newer publication,
                        # never a conflicting replay with the same URL and timestamp.
                        if published <= old["published"]:
                            continue
                        refresh_date = True
                    ranking_changed |= bool(not old or refresh_date or old["title"] != title or old["summary"] != summary)
                    db.execute(
                        """INSERT INTO discovery_signal(url,feed,title,summary,published,project_id,batch_id)
                           VALUES (?,?,?,?,?,?,?)
                           ON CONFLICT(url) DO UPDATE SET title=excluded.title,summary=excluded.summary,
                           project_id=excluded.project_id,batch_id=excluded.batch_id,
                           published=CASE WHEN ? THEN excluded.published ELSE discovery_signal.published END""",
                        (url, label, title, summary, published, project, batch, refresh_date),
                    )
                expired = db.execute("DELETE FROM discovery_signal WHERE published<?", ((now - FRESH).isoformat(),)).rowcount
                db.execute("DELETE FROM discovery_dismissal WHERE until<=?", (now.isoformat(),))
            has_rows = has_rows or bool(rows) or bool(expired)
        if due and not self.stopping.is_set():
            self.changed()
            # 只有完成的采集才推进兜底时钟，采集中退出可在下次启动补查。
            with self.inbox_lock, self.store.connect() as db:
                inbox = setting(db, INBOX, {})
                if inbox.get("due") == due and not inbox.get("items"):
                    if completed:
                        save_setting(db, INBOX, {"due": (now + EMPTY_INTERVAL).isoformat()})
                    else:
                        failures = min(inbox.get("feed_failures", 0) + 1, 4)
                        retry = now + timedelta(seconds=retry_delay(failures))
                        save_setting(db, INBOX, {"due": retry.isoformat(), "feed_failures": failures})
        if (has_rows or due) and not self.stopping.is_set():
            if ranking_changed:
                self.changed()
            self.background.emit("timeline", {})

    def close(self):
        self.stopping.set()
        if self.ranking:
            self.ranking.close()
        with self.worker_lock:
            worker = self.feed_worker
        if worker:
            worker.join(timeout=1)
