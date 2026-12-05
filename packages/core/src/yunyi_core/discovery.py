"""基于已授权后台任务的项目发布发现。发布说明始终是待展示的数据。"""

import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import quote
from uuid import uuid4

from .errors import UserError
from .storage import message

REQUEST = re.compile(
    r"(?:请(?:帮我)?|帮我)?\s*(?:为(?P<project>[\w .-]{1,60}?)\s*)?"
    r"(?P<action>停止关注|不用关注|暂停关注|继续关注|关注)\s*"
    r"(?P<target>OpenUI|Tauri|ECharts)(?:\s*的?(?:发布|新进展|更新))?",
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
            if any(term in lowered for term in terms):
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


class Discovery:
    def __init__(self, background):
        self.background = background
        self.store = background.store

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
            isinstance(word, str) and 2 <= len(word.strip()) <= 40 for word in terms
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

    def configure(self, task, revision, installed="", urgent=False):
        if not self.background.trust.permits("background"):
            raise UserError("请先开启全局执行授权。")
        self._policy(installed, urgent)
        with self.background.lock, self.store.connect() as db:
            selected = db.execute(
                """SELECT t.revision FROM background_task t JOIN project_watch w ON t.id=w.task WHERE t.id=?""",
                (task,),
            ).fetchone()
            if selected is None or selected["revision"] != revision:
                raise UserError("关注已变化，请重新打开。")
            db.execute("UPDATE project_watch SET installed=?,urgent=? WHERE task=?", (installed, int(urgent), task))
            db.execute("UPDATE background_task SET delivery=?,revision=revision+1 WHERE id=?",
                       ("notification" if urgent else "silent", task))
        self.background.emit("timeline", {})
        return {"saved": True}

    @staticmethod
    def _policy(installed, urgent):
        if not isinstance(installed, str) or installed and not VERSION.fullmatch(installed):
            raise UserError("当前版本请填写完整版本号，例如 1.2.1。")
        if type(urgent) is not bool or urgent and not installed:
            raise UserError("主动提醒需要知道当前使用的版本。")

    def snapshot(self, db, messages, *, historical=False):
        blocked = not self.background.trust.permits("background")
        watches = [dict(row) for row in db.execute(
            """SELECT w.task,w.project,w.repo,w.baseline,w.installed,w.urgent,t.state,t.revision,
                      (SELECT r.state FROM background_run r WHERE r.task=t.id ORDER BY r.rowid DESC LIMIT 1) AS last_run
               FROM project_watch w JOIN background_task t ON t.id=w.task ORDER BY w.rowid DESC"""
        )]
        users = [m for m in messages if m["role"] == "用户"][-12:] if not historical else []
        known = list(dict.fromkeys([w["project"] for w in watches] + ["云仪", "Yunyi"]))
        context = next((m for m in reversed(users) if "换个话题" in m["body"]
                        or NAMED_PROJECT.search(m["body"]) or any(
                            name.casefold() in m["body"].casefold() for name in known
                        )), None)
        context_project = None
        seed = None
        if context:
            body = context["body"].casefold()
            projects = {"云仪" if name == "Yunyi" else name for name in known if name.casefold() in body}
            context_project = next(iter(projects)) if len(projects) == 1 else None
            named = NAMED_PROJECT.search(context["body"])
            if named and PROJECT.fullmatch(named[1]):
                context_project = "云仪" if named[1].casefold() == "yunyi" else named[1]
            # 识别命名项目，不把聊天内容发送给采集器。
            if context_project and ("换个话题" not in body or any(n.casefold() in body for n, _, _ in CATALOG)):
                for name, repo, _ in CATALOG:
                    if name.casefold() in body and not any(w["project"].casefold() == context_project.casefold() and w["repo"] == repo for w in watches):
                        seed = {"project": context_project, "repo": repo, "name": name, "source": context["id"]}
                        break
            elif "换个话题" in body:
                context_project = None
        update = None
        if context_project and not blocked:
            found = db.execute(
                """SELECT d.task,d.tag,d.title,d.evidence,d.url,d.published,w.project,w.repo
                   FROM project_release d JOIN project_watch w ON w.task=d.task
                   JOIN background_task t ON w.task=t.id
                   WHERE w.project=? COLLATE NOCASE AND t.state='启用' AND d.priority='quiet' AND d.dismissed=0
                     AND d.published>=? ORDER BY d.published DESC LIMIT 1""",
                (context_project, (datetime.now(timezone.utc) - timedelta(days=14)).isoformat()),
            ).fetchone()
            update = dict(found) if found else None
        return {"candidate": seed, "update": update, "watches": watches, "blocked": blocked, "project": context_project}

    def dismiss(self, task, tag):
        with self.store.connect() as db:
            db.execute("UPDATE project_release SET dismissed=1 WHERE task=? AND tag=? AND priority='quiet'", (task, tag))
        self.background.emit("timeline", {})
        return {"saved": True}
