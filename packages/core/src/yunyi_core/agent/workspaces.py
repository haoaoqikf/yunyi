"""为单次项目任务解析目录。只使用用户给出的锚点和已知项目，不扫描整台电脑。"""

import json
import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path

_WINDOWS_PATH = r"""(?:[A-Za-z]:[\\/]|\\\\)[^\n，。；！？`"'<>|?*]*"""
_POSIX_PATH = r"""(?<![/:\w])/[^\n，。；！？`"'<>|?*]*"""
_QUOTED = r"""`([^\n`]+)`|“([^\n”]+)”|"([^"\n]+)"|'([^'\n]+)'"""
_DIRECT_WINDOWS = re.compile(_QUOTED + r"|" + _WINDOWS_PATH)
_DIRECT_POSIX = re.compile(_QUOTED + r"|" + _POSIX_PATH)
_DIRECT = _DIRECT_WINDOWS if os.name == "nt" else _DIRECT_POSIX
# Remove URL spans before matching Windows drive syntax ('s://…' is not drive S:).
_WEB_URL = re.compile(r"""(?i)(?<![a-z0-9+.-])[a-z][a-z0-9+.-]+://[^\s，。；！？`"'<>]+""")
_LOCAL_SELECTION = re.compile(r"(?:用|选|改用|就)\s*(?:第?\s*)?[一二三123]\s*(?:个|项)")
_WINDOWS_ANCHOR = re.compile(r"^(?:[A-Za-z]:[\\/]|[\\/]{2})")
_WRITE_OR_RUN = re.compile(
    r"修改|更改|更新|编辑|写入|写到|写个|覆盖|重命名|删除|删掉|移除|移动|创建|新建|提交|推送|拉取|"
    r"执行|运行|跑(?:一下|测试|命令|脚本|构建)|安装|启动|修复|改(?:一下|这个|其中|仓库|项目|代码|文件)|"
    r"(?<![a-z])(?:git\s+(?:add|commit|switch|checkout|pull|push|reset|restore|rm)|npm\s+run|pytest|powershell)(?![a-z])",
    re.I,
)
_READ_LEAD = re.compile(
    r"^[\s，,：:。]*(?:(?:帮我|请|先)\s*)*(?:看看|看一下|查看|检查|读(?:一下|取)?|阅读|分析|介绍|解释|总结|判断|"
    r"辨认|识别|是什么|这是|这个|怎么样|how\b|what\b|inspect\b|review\b|analyze\b)", re.I,
)
_NEXT_ACTION = re.compile(
    r"(?:然后|接着|随后|并请|再帮我|再请)\s*(?:你|帮我|请)?\s*(?:" + _WRITE_OR_RUN.pattern + r")", re.I,
)


def requests_write_or_command(body):
    text = _DIRECT.sub(" ", _WEB_URL.sub(" ", body))
    if _READ_LEAD.search(text) and not _NEXT_ACTION.search(text):
        return False
    return bool(_WRITE_OR_RUN.search(text))


_PROJECT = re.compile(
    r"(?:在.{0,80}(?:目录|仓库|项目)(?:里|下)|"
    r"(?:改|写入|写到|编辑|修改|更新|删除|移除|提交|推送|跑|运行|执行|整理|检查|继续|处理|生成|创建).{0,100}"
    r"(?:README(?:\.md)?|项目|仓库|代码|依赖|测试|构建|配置文件|\.py\b|\.txt\b|\.md\b|\.json\b|\.tsx?\b)|"
    r"(?:项目|仓库|代码|依赖|测试|构建|README).{0,60}(?:改|写|编辑|更新|提交|推送|跑|运行|执行|整理|检查|测试))",
    re.I,
)
_DELIVERY = re.compile(r"(?:下载|另存|导出|保存|放)(?:到|在|进)?[^。！？]{0,33}(?:桌面|下载目录)|(?:下载|导出)这|做个网页|生成.{0,10}网页")
_TASK_REFERENCE = re.compile(r"^\s*(?:请)?(?:接着|继续|刚才那个|上一个|用这个|在这个项目|同一个项目|改用)")
_CORRECTION = re.compile(r"不是.{0,50}是|另一个(?:项目|仓库)|(?:项目|仓库)(?:选错|找错)|^\s*(?:改|换)用")
_ORDINAL = re.compile(r"(?:选|用|就|改用)?\s*(?:第\s*)?([一二三123])\s*(?:个|项|个项目)[。！!\s]*$")
_SAVE_SETTING = re.compile(r"(?:以后|默认|长期|一直|设置|配置|固定).{0,24}(?:目录|存[到在放]|放[进到在])|(?:目录).{0,18}(?:设为|改为|改成)")
_NAMED_PROJECT = re.compile(
    r'(?:项目|仓库)\s*[`“"]([A-Za-z0-9_.\-\u4e00-\u9fff]+)[`”"]|'
    r'([A-Za-z0-9][A-Za-z0-9_.-]{1,63})\s*(?:项目|仓库|的\s*(?:README|代码|项目))',
    re.I,
)
_AUDIO_ONLY = re.compile(r"^(?!.*(?:终端|命令|PowerShell)).*(?:静音|音量|(?:打开|关闭|恢复).{0,8}(?:声音|音频)|(?:声音|音频).{0,8}(?:打开|关闭|恢复))", re.I)


@dataclass(frozen=True)
class WorkspaceChoice:
    path: str = ""
    project: bool = False
    clarification: str = ""
    prior_request: str = ""
    read_only: bool = False
    read_target: str = ""


def question_text(store, question):
    with store.connect() as db:
        row = db.execute("SELECT body FROM message WHERE id=? AND role='用户'", (question,)).fetchone()
    return row["body"] if row else ""


def setting_intent(body):
    return bool(_SAVE_SETTING.search(body)) and not bool(
        re.search(r"(?:只|就)?这次|本次|这回|(?:不用|不要|不必|别)(?:去|再|自己)?(?:配置|设置|修改)(?:默认|长期)?目录", body)
    )


def audio_only(body):
    return bool(_AUDIO_ONLY.search(body))


def user_path_mentions(body, *, windows=None):
    """仅解析用户原文中的本地路径；可独立验证 Windows 的语法。"""
    pattern = _DIRECT if windows is None else _DIRECT_WINDOWS if windows else _DIRECT_POSIX
    for hit in pattern.finditer(_WEB_URL.sub(" ", body)):
        quoted = next((p for p in hit.groups() if p is not None), None)
        value = quoted if quoted else hit.group().strip()
        if not quoted:
            value = re.split(
                r"\s+(?=(?:请|帮我|分析|查看|检查|介绍|读取|看看|这是|怎么样|inspect\b|analyze\b|review\b))"
                r"|\s*(?:里面|下的|这个项目|里跑|里改|里修改|里执行)\b",
                value, maxsplit=1, flags=re.I,
            )[0].strip().rstrip(" ,.，。；）)")
        if _WINDOWS_ANCHOR.match(value) or value.startswith("/"):
            yield value


def user_paths(body):
    """仅解析用户原文；不把网络路径交给文件系统。"""
    for value in user_path_mentions(body):
        try:
            path = Path(value)
            if path.is_absolute() and not value.startswith(("//", "\\\\")):
                yield path
        except (OSError, ValueError):
            continue


def local_path_without_aliases(path, *, allow_missing=False):
    """只接受普通本地路径，验证每级目录，不跟随链接或 Windows 重解析点。"""
    try:
        if (not path.is_absolute() or path.parts[0].startswith(("//", "\\\\"))
                or ".." in path.parts or (os.name == "nt" and any(":" in part for part in path.parts[1:]))):
            return None
        for ancestor in (*reversed(path.parents), path):
            try:
                attrs = ancestor.lstat()
            except FileNotFoundError:
                if allow_missing and ancestor == path and path.parent.is_dir():
                    break
                return None
            if (stat.S_ISLNK(attrs.st_mode) or
                    getattr(attrs, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 1024)):
                return None
        return path.resolve(strict=not allow_missing)
    except (OSError, RuntimeError, ValueError):
        return None


def _directory(value):
    try:
        path = Path(value).resolve(strict=True)
        if path.parent != path and path.is_dir():
            return path
    except (OSError, ValueError):
        pass
    return None


def _inside(path, root):
    return path == root or root in path.parents


def _known(store, default):
    candidates = [_directory(default)] if default else []
    with store.connect() as db:
        rows = db.execute(
            """SELECT DISTINCT a.workdir FROM agent_run a
               JOIN agent_step s ON s.run=a.id AND s.kind='result' AND s.state='完成'
               WHERE a.state='完成' AND a.workdir<>'' AND s.title IN
               ('read_file','write_file','edit_file','list_directory','start_command','show_file','share_resource')
               ORDER BY a.id DESC LIMIT 30""",
        ).fetchall()
    return list(dict.fromkeys(candidate for candidate in [*candidates, *(_directory(row[0]) for row in rows)]
                              if candidate is not None))


def _previous(store, item, question):
    if not question:
        return None, [], "", None
    with store.connect() as db:
        row = db.execute(
            """SELECT r.id, u.detail, u.body FROM message r LEFT JOIN message u ON u.id=r.reply_to
               WHERE r.role='云仪' AND r.id<?
               AND (r.item=? OR (r.item IS NULL AND ? IS NULL))
               ORDER BY r.id DESC LIMIT 1""", (question, item, item),
        ).fetchone()
        task = db.execute(
            """SELECT a.workdir FROM agent_run a JOIN message m ON m.id=a.question
               JOIN message r ON r.reply_to=m.id
               WHERE r.id=? AND a.state='完成' AND m.status='完成' AND a.workdir<>''
               ORDER BY a.id DESC LIMIT 1""", (row["id"],),
        ).fetchone() if row else None
    if row:
        metadata = json.loads(row["detail"] or "{}")
        raw = metadata.get("workspace_candidates")
        if isinstance(raw, list) and all(isinstance(path, str) for path in raw):
            return (_directory(task[0]) if task else None, [path for path in map(_directory, raw) if path],
                    row["body"] or "", metadata.get("workspace_read_target"))
    return (_directory(task[0]) if task else None, [], "",
            metadata.get("workspace_read_target") if row else None)


def _previous_writes(store, question, item):
    if not question:
        return None, []
    with store.connect() as db:
        run = db.execute(
            """SELECT a.id, a.workdir FROM message m
               JOIN agent_run a ON a.question=m.reply_to
               WHERE m.role='云仪' AND m.id<? AND a.state='完成'
               AND (m.item=? OR (m.item IS NULL AND ? IS NULL))
               ORDER BY m.id DESC, a.id DESC LIMIT 1""", (question, item, item),
        ).fetchone()
        if not run or not run["workdir"]:
            return None, []
        rows = db.execute(
            """SELECT s.title,s.detail FROM agent_step s JOIN agent_step r ON
               r.run=s.run AND r.call_id=s.call_id AND r.kind='result' AND r.state='完成'
               WHERE s.run=? AND s.kind='tool'
               AND s.title IN ('write_file','edit_file','create_directory','move_to_trash','start_command')
               ORDER BY s.seq LIMIT 8""", (run["id"],),
        ).fetchall()
    names = []
    for row in rows:
        try:
            fields = json.loads(row["detail"])
            if isinstance(fields, str):
                fields = json.loads(fields)
        except (TypeError, ValueError):
            fields = {}
        if not isinstance(fields, dict):
            fields = {}
        value = fields.get("path") or fields.get("paths")
        if isinstance(value, str):
            names.append(value[:100])
        elif isinstance(value, list):
            names.extend(x[:100] for x in value[:8] if isinstance(x, str))
        else:
            names.append({
                "write_file": "写入文件（具体路径需核实）",
                "edit_file": "编辑文件（具体路径需核实）",
                "create_directory": "创建目录（具体路径需核实）",
                "move_to_trash": "移动到回收站（具体路径需核实）",
                "start_command": "已启动命令（文件变更需核实）",
            }[row["title"]])
    return run["workdir"], names


def _clarify(matches):
    names = "、".join(f"{i}「{path}」" for i, path in enumerate(matches, 1))
    if names:
        return f"找到多个可能的项目：{names}。选一个项目名称或序号就行；我还没改文件。"
    return "我还没找到这项任务对应的项目。告诉我项目名或发来确切路径，我再继续；不用设置长期工作目录。"


def _wait_for_project(store, question, choices):
    if question:
        with store.connect() as db:
            db.execute(
                """UPDATE message SET detail=json_set(COALESCE(detail,'{}'),'$.workspace_candidates',json(?))
                   WHERE id=? AND role='用户'""",
                (json.dumps([str(path) for path in choices]), question),
            )
    return WorkspaceChoice("", True, _clarify(choices))


def _invalid_explicit(message):
    return WorkspaceChoice(
        clarification=message + " 我不会改用默认目录。请在对话里更正目标路径。",
    )


def explicit_project_read(body):
    """执行工具曝光的只读提示，不查询目录，也不能代替工具边界检查。"""
    return (not setting_intent(body) and bool(next(user_path_mentions(body), None))
            and not requests_write_or_command(body))


def project_correction_notice(store, body, item, question):
    if ("项目" not in body and "仓库" not in body) or not _CORRECTION.search(body) or re.search(
        r"(?:重新|再|继续|也|还要)(?:去|把它)?(?:修改|更新|改|运行|执行|写入)", body,
    ):
        return ""
    changed_root, changed_files = _previous_writes(store, question, item)
    if not changed_files:
        return ""
    return (f"上一轮已在「{changed_root}」执行：{'、'.join(changed_files)}。"
            "本轮还没有重跑，也不会自动撤销。你可以说明要保留原改动，还是处理原改动后再对新项目执行。")


def workspace_followup_request(store, item, question, body):
    """给模型补回待明确项目的一轮任务，不检查磁盘或选择目录。"""
    selecting = bool(next(user_path_mentions(body), None) or _ORDINAL.search(body) or
                     re.match(r"^\s*(?:请)?(?:用|选|改用|就)[^。！？]{1,40}[。！!]?\s*$", body))
    if not question or not selecting:
        return ""
    with store.connect() as db:
        row = db.execute(
            """SELECT u.body, u.detail FROM message r JOIN message u ON u.id=r.reply_to
               WHERE r.role='云仪' AND r.id<? AND (r.item=? OR (r.item IS NULL AND ? IS NULL))
               ORDER BY r.id DESC LIMIT 1""", (question, item, item),
        ).fetchone()
    return row["body"] if row and "workspace_candidates" in json.loads(row["detail"] or "{}") else ""


def exposes_project_write_tools(body, default, *, former_request=""):
    """只决定可呈现的工具说明。项目查找与权限检查均不在这一步进行。"""
    if former_request:
        return requests_write_or_command(former_request) or requests_write_or_command(body)
    if _READ_LEAD.search(_DIRECT.sub(" ", _WEB_URL.sub(" ", body))) and not requests_write_or_command(body):
        return False
    return bool(default or _PROJECT.search(body) or requests_write_or_command(body) or _LOCAL_SELECTION.search(body))


def resolve_workspace(store, body, *, default="", item=None, question=None):
    configured = _directory(default) if default else None
    if setting_intent(body) or (_DELIVERY.search(body) and not requests_write_or_command(body)
                                and not _READ_LEAD.search(_DIRECT.sub(" ", body))):
        return WorkspaceChoice(str(configured or ""))
    known = _known(store, default)
    previous, offered, prior_request, previous_read_target = _previous(store, item, question)
    project = bool(_PROJECT.search(body))
    correction = "" if prior_request else project_correction_notice(store, body, item, question)
    if correction:
        return WorkspaceChoice(clarification=correction)
    mentions = list(dict.fromkeys(user_path_mentions(body)))
    paths = list(dict.fromkeys(user_paths(body)))
    if mentions:
        if len(mentions) != 1 or len(paths) != 1:
            return _invalid_explicit("这次提供了多个路径，请保留一个要处理的明确目标。"
                                     if len(mentions) != 1 else "这个路径不是可用的本地项目或文件路径。")
        request = prior_request if prior_request and not project else body
        read_only = not requests_write_or_command(request)
        raw = paths[0]
        allow_missing_file = not read_only and bool(raw.suffix)
        target = local_path_without_aliases(raw, allow_missing=allow_missing_file)
        if target is None or (not target.is_dir() and not target.is_file() and not allow_missing_file):
            return _invalid_explicit("指定路径不存在、无法访问，或不支持对此路径操作。")
        if read_only:
            directory = _directory(target if target.is_dir() else target.parent)
            if directory is None:
                return _invalid_explicit("请指定具体的项目目录或文件，不使用整块磁盘。")
            return WorkspaceChoice(
                str(directory), project=True, prior_request=prior_request if not project else "",
                read_only=True, read_target=str(target) if target.is_file() else "",
            )
        # 显式写入沿用已知项目的已授权边界；否则只接纳用户指定的新项目。
        roots = [root for root in known if _inside(target, root)]
        directory = max(roots, key=lambda p: len(p.parts)) if roots else _directory(
            target if target.is_dir() else target.parent,
        )
        if (not directory or (not roots and (directory == Path.home().resolve() or
                                            directory.parent == Path.home().resolve().parent))):
            return _invalid_explicit("请指定具体的项目目录，不能将整个磁盘或用户主目录作为写入目标。")
        return WorkspaceChoice(str(directory), project=True, prior_request=prior_request if not project else "")
    matching = [p for p in known if p.name.casefold() in body.casefold() or str(p).casefold() in body.casefold()]
    if offered and not project:
        lower = body.casefold()
        drive = re.search(r"(?<![a-z])([a-z])\s*(?:盘|:)", lower)
        by_label = [
            p for p in offered
            if str(p).casefold() in lower
            or (drive and p.drive.casefold() == f"{drive.group(1)}:")
            or (len(p.parent.name) > 2 and p.parent.name.casefold() in lower)
        ]
        if len(by_label) == 1:
            return WorkspaceChoice(str(by_label[0]), True, prior_request=prior_request)
    ordinal = _ORDINAL.search(body)
    if ordinal and offered:
        index = "一二三".index(ordinal.group(1)) if ordinal.group(1) in "一二三" else int(ordinal.group(1)) - 1
        if index < len(offered):
            return WorkspaceChoice(str(offered[index]), True, prior_request=prior_request)
    if not project and not (_TASK_REFERENCE.search(body) and previous) and not (prior_request and matching):
        return WorkspaceChoice(str(configured or ""))
    if _TASK_REFERENCE.search(body) and previous and (not matching or previous in matching):
        return WorkspaceChoice(
            str(previous), True, read_only=previous_read_target is not None and not requests_write_or_command(body),
            read_target=previous_read_target or "",
        )
    if len(matching) == 1:
        return WorkspaceChoice(str(matching[0]), True, prior_request=prior_request if not project else "")
    if len(matching) > 1:
        return _wait_for_project(store, question, matching[:3])
    if configured and not _NAMED_PROJECT.search(body):
        return WorkspaceChoice(str(configured), True)
    return _wait_for_project(store, question, [])
