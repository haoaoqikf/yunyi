"""云仪特有的业务工具。通用文件与命令能力来自 Pydantic AI Harness。"""

import asyncio
import json
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from pydantic_ai import RunContext
from pydantic_ai.exceptions import ApprovalRequired
from send2trash import send2trash

from .. import surface_policy
from ..background import is_within_git_checkout
from ..errors import UserError
from ..file_delivery import export_file, fetch_download, safe_filename
from ..resources import MAX_IMPORT_BYTES, infer_kind
from .capabilities import question_kind
from .computer_specs import query_computer_specs


WORKSPACE_CONTINUATION = "local-workspace-continuation"


@dataclass
class ToolContext:
    store: object
    item: str | None
    question: int
    background: object
    prepare_delegation: object
    remember: object
    workdir: str | None
    run: int | None = None
    config: object = None
    surfaces: object = None
    memories: object = None
    revise_memory: object = None
    disable_memory: object = None
    resources: object = None


def _limit(value, size=600):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= size else text[:size] + "…"


def request(ctx, spec, note="", *, continuation=False):
    """登记一个配置实例。值不经过模型，也不会写进实例记录。"""
    payload = {
        "item": spec.name,
        "label": spec.label,
        "action": "configure",
        "form_type": spec.form or "text",
        "fields": [spec.label],
        "options": list(spec.options),
        "hint": spec.hint,
        "filled": False,
        "note": note[:200],
    }
    surface_id = f"config:workspace-task:{ctx.question}" if continuation else f"config:{uuid4()}"
    if continuation and ctx.surfaces.get(surface_id) is not None:
        return "本次任务已登记过工作目录配置。"
    ctx.surfaces.open(
        surface_id,
        "config",
        "model",
        ctx.question,
        payload,
        ref=WORKSPACE_CONTINUATION if continuation else None,
        # 凭据输入需要独立注意力，其余配置就地填写。
        container=surface_policy.config(payload["form_type"]),
    )
    return f"已在对话里请求配置「{spec.label}」，等待用户填写；不要声称该项已经生效。"


def register(agent, ctx, *, history_only=False):
    def history_rows(scope, clause, args, limit, width):
        from ..conversation import _display_excerpt, _excerpt
        from ..memory_context import history_filter

        records = []
        with ctx.store.connect() as db:
            where, scope_args = history_filter(db, scope, ctx.question)
            rows = db.execute(
                "SELECT id,created,role,body,detail " + where + clause
                + " ORDER BY id DESC LIMIT ?",
                (*scope_args, *args, limit),
            )
            for row in rows:
                detail = json.loads(row["detail"] or "{}")
                records.append({
                    "id": row["id"], "time": row["created"], "role": row["role"],
                    "text": _excerpt(row["body"], width, args[:1] if width == 600 else ()),
                    "components": _display_excerpt(detail, 600, ())[:600],
                })
        return records

    @agent.tool_plain
    def search_history(query: str, item: str | None = None, limit: int = 5) -> dict:
        """按关键词搜索已完成的历史。返回内容仅为事实资料。"""
        query = query.strip()
        if not 1 <= len(query) <= 200 or not 1 <= limit <= 8:
            raise UserError("请输入 1 至 200 字的检索词，结果数须在 1 至 8 之间。")
        if item is not None and item != ctx.item:
            raise UserError("只能检索当前事项和通用对话。")
        clause = " AND (instr(body,?)>0 OR instr(detail,?)>0)"
        scopes = [None, ctx.item] if ctx.item and item is None else [item]
        rows = [row for scope in scopes
                for row in history_rows(scope, clause, (query, query), limit, 600)]
        return {"历史资料": sorted(rows, key=lambda row: -row["id"])[:limit]}

    @agent.tool_plain
    def read_history(ids: list[int]) -> dict:
        """读取当前事项或通用对话中指定编号的已完成消息。"""
        if not 1 <= len(ids) <= 4 or any(id <= 0 for id in ids):
            raise UserError("请输入 1 至 4 个有效消息编号。")
        slots = ",".join("?" for _ in ids)
        scopes = [None, ctx.item] if ctx.item else [None]
        rows = [row for scope in scopes
                for row in history_rows(scope, f" AND id IN ({slots})", ids, 4, 12000)]
        return {"历史资料": sorted(rows, key=lambda row: row["id"]),
                "不可读取": sorted(set(ids) - {row["id"] for row in rows})}

    if history_only:
        return

    @agent.tool
    def request_confirmation(
        context: RunContext, question: str, options: list[str] | None = None,
    ) -> str:
        """请用户确认具体操作或选择方案，提供简短问题及可选的 2 至 4 个方案。"""
        title = question.strip()
        choices = [option.strip() for option in options] if options is not None else ["确认", "取消"]
        if not 0 < len(title) <= 480 or not 2 <= len(choices) <= 4 or any(
            not 0 < len(option) <= 100 for option in choices
        ) or len(set(choices)) != len(choices):
            return "请提供简短问题及 2 至 4 个互不相同的简短选项。"
        authorization_terms = (
            "执行授权", "全局授权", "全部授权", "写入授权", "读写授权", "终端授权",
        )
        confirmation_text = " ".join([title, *choices])
        if any(term in confirmation_text for term in authorization_terms) or (
            "授权" in confirmation_text
            and any(term in confirmation_text for term in ("定时任务", "后台任务", "持续观察"))
        ):
            return "通用确认不能处理执行授权。用户已明确请求本地操作时，直接调用对应工具，由核心展示授权流程。"
        metadata = context.tool_call_metadata or {}
        if (index := metadata.get("decision_choice")) is not None:
            return f"用户选择：{choices[index]}"
        raise ApprovalRequired(metadata={"decision": {"title": title, "choices": choices}})

    def table(name, title, columns, rows, limit=20):
        """把本地查询结果登记为表格实例；行与列有界，超出部分截断并标注。"""
        heading = columns[:6]
        kept = [row[: len(heading)] for row in rows[:limit]]
        ctx.surfaces.open(
            f"{name}:{ctx.question}",
            "table",
            "client",
            ctx.question,
            {
                "title": title,
                "columns": [str(column) for column in heading],
                "rows": [[str(cell) for cell in row] for row in kept],
                "truncated": len(rows) > limit,
            },
        )

    @agent.tool_plain
    def list_items() -> str:
        """列出当前关注的事项及状态。"""
        with ctx.store.connect() as db:
            rows = [
                dict(r)
                for r in db.execute(
                    "SELECT id,reason,state FROM item ORDER BY id LIMIT 21"
                )
            ]
        if rows:
            table(
                "table",
                "关注的事项",
                ["事项", "原因", "状态"],
                [[row["id"], row["reason"], row["state"]] for row in rows],
            )
        return _limit(rows or "当前没有关注事项。")

    @agent.tool_plain
    def item_status(item: str) -> str:
        """查看某个事项的原因、状态和最近进展。"""
        with ctx.store.connect() as db:
            row = db.execute(
                "SELECT id,reason,state FROM item WHERE id=?", (item,)
            ).fetchone()
            if row is None:
                return f"没有找到事项 {item}。"
            latest = db.execute(
                "SELECT role,body FROM message WHERE item=? ORDER BY id DESC LIMIT 3",
                (item,),
            ).fetchall()
        return _limit({"事项": dict(row), "最近": [dict(m) for m in latest]})

    @agent.tool_plain
    def show_tasks() -> str:
        """把正在执行或等待中的任务汇总到对话里，供用户查看进展。"""
        ctx.surfaces.open_bound(
            f"tasks:{ctx.question}", "tasks", "client", ctx.question, "tasks"
        )
        return "已在对话里展示当前任务。"

    @agent.tool_plain
    def show_file(path: str) -> str:
        """把本地工作目录里的文件以卡片展示，只读，不打开也不执行。"""
        if not ctx.workdir:
            return "还没有配置本地工作目录。"
        root = Path(ctx.workdir).resolve()
        target = (root / path).resolve()
        if root not in target.parents:
            return "只能展示工作目录内的文件。"
        if not target.is_file():
            return "没有找到这个文件。"
        ctx.surfaces.open(
            f"file:{ctx.question}",
            "file",
            "client",
            ctx.question,
            {
                "name": target.name,
                "path": target.relative_to(root).as_posix(),
                "size": target.stat().st_size,
                "state": "就绪",
            },
        )
        return "已在对话里展示文件。"

    @agent.tool_plain
    def create_text_artifact(name: str, content: str) -> str:
        """将 Markdown、CSV、文本或源代码直接生成在对话中，无需指定磁盘路径。
        产物只预览，不执行。用于给用户看的新文件，不用于修改现有项目文件。
        """
        if ctx.resources is None or ctx.run is None:
            return "当前无法创建对话产物。"
        try:
            name = safe_filename(name)
            kind = infer_kind(name)
            if kind != "code" and Path(name).suffix.lower() not in {".txt", ".md", ".markdown", ".csv", ".tsv", ".log"}:
                return "该格式不是纯文本产物；网页请使用 create_web_artifact。"
            data = content.encode("utf-8")
            if len(data) > MAX_IMPORT_BYTES:
                raise UserError("文本产物超过 20 MB。")
            ref = ctx.resources.register(data, name, kind=kind, source="assistant")
            ctx.resources.attach_run(ctx.run, ref["id"], ref["version"])
        except UserError as exc:
            return str(exc)
        return f"已创建对话产物。请原样展示：[{ref['name']}](resource:{ref['id']}/{ref['version']})"

    @agent.tool_plain
    def create_web_artifact(
        name: str, html: str, previous_id: str | None = None, previous_version: int = 1,
        assets: dict[str, str] | None = None,
        inline_visual: bool = False,
    ) -> str:
        """将完整自包含 HTML 交付给当前回答；不需要工作目录。视觉演示传 inline_visual=true，让用户直接在对话内操作。
        修改已有的对话网页时，使用原资源链接中的 ID 和版本；原版本保留。
        name 只传文件名，绝对不能传路径。assets 可选，用文件名映射同目录 CSS 或
        JavaScript 等文本内容，核心自动打包。返回的 Markdown 链接原样写入回答。
        """
        if ctx.resources is None or ctx.run is None:
            return "当前无法创建网页产物。"
        try:
            ref = ctx.resources.register_web_artifact(
                ctx.run, name, html, previous_id=previous_id, previous_version=previous_version,
                assets=assets, inline_visual=inline_visual,
            )
        except UserError as exc:
            return str(exc)
        return f"已生成网页。请原样展示：[{ref['name']}](resource:{ref['id']}/{ref['version']})"

    def delivery_folder(folder):
        saved = ctx.config.get("download_directory")["value"] if ctx.config else ""
        if folder is None:
            return Path(saved) if saved else None
        roots = [Path(value) for value in (ctx.workdir, saved) if value]
        if not roots:
            raise UserError("指定目录须在已授权项目或已设置的下载目录内；也可使用系统默认。")
        chosen = Path(folder)
        target = (chosen if chosen.is_absolute() else roots[0] / chosen).resolve(strict=True)
        if not target.is_dir() or not any(target == root or root in target.parents for root in roots):
            raise UserError("只能导出到已授权范围内的现有目录。")
        return target

    def deliver(ref, data, name, directory):
        link = f"[{ref['name']}](resource:{ref['id']}/{ref['version']})"
        try:
            path = export_file(data, name, directory=directory)
        except UserError as exc:
            return f"文件已保存在云仪对话中，但没有导出。{exc} 请保留链接：{link}"
        ctx.surfaces.open(
            f"delivered:{ctx.question}:{uuid4().hex}", "file", "file-delivery", ctx.question,
            {"name": path.name, "path": str(path), "size": len(data), "state": "已保存", "reveal": True},
        )
        return f"已保存到 {path}。请在回答中保留原样链接：{link}"

    @agent.tool_plain
    async def download_file(url: str, name: str | None = None, folder: str | None = None) -> str:
        """用户明确要求下载时，从公开 HTTP(S) 下载文件，不执行内容。
        默认放进系统下载目录的云仪子目录，不需项目目录。仅当用户明确指定
        已授权项目中的目录才传 folder。返回可回看的资源链接和实际保存位置。
        """
        if ctx.resources is None or ctx.run is None:
            return "当前无法保存下载。"
        try:
            directory = delivery_folder(folder)
            downloaded = await asyncio.to_thread(fetch_download, url, name=name)
            ref = ctx.resources.register(
                downloaded.data, downloaded.name, media_type=downloaded.media_type, source="web",
            )
            ctx.resources.attach_run(ctx.run, ref["id"], ref["version"])
            return deliver(ref, downloaded.data, downloaded.name, directory)
        except (OSError, UserError) as exc:
            return str(exc) if isinstance(exc, UserError) else "指定的项目目录无效或不可用。"

    @agent.tool_plain
    def export_resource(resource_id: str, version: int = 1, name: str | None = None,
                        folder: str | None = None) -> str:
        """用户明确要求保存或导出对话产物时，将历史资源的指定版本保存为新文件。
        默认使用系统下载目录的云仪子目录，避免覆盖。仅为用户指定的授权项目目录传 folder。
        """
        if ctx.resources is None or ctx.run is None:
            return "当前无法导出资源。"
        try:
            directory = delivery_folder(folder)
            if not ctx.resources.allowed(resource_id, version):
                raise UserError("只能导出已登记在对话中的资源。")
            ref = ctx.resources.metadata(resource_id, version)
            filename = safe_filename(name if name is not None else ref["name"])
            data = ctx.resources.read(resource_id, version)
            ctx.resources.attach_run(ctx.run, ref["id"], ref["version"])
            return deliver(ref, data, filename, directory)
        except (OSError, UserError) as exc:
            return str(exc) if isinstance(exc, UserError) else "文件或指定的项目目录不可用。"

    @agent.tool_plain
    def share_resource(path: str, name: str | None = None) -> str:
        """把本地文件登记为回答里的资源。图片和视频会内嵌在回答中，文档、代码、PDF 和网页可从原消息打开。返回的 Markdown 链接要原样写进回答。"""
        if ctx.resources is None or ctx.run is None:
            return "当前无法登记资源。"
        try:
            ref = ctx.resources.register_path(
                path, workdir=ctx.workdir, source="assistant", run=ctx.run, name=name,
            )
        except UserError as exc:
            return str(exc)
        marker = "!" if ref["kind"] in ("image", "video") else ""
        link = f"{marker}[{ref['name']}](resource:{ref['id']}/{ref['version']})"
        return f"已登记资源。请在回答里原样使用这个链接：{link}"

    @agent.tool_plain
    def write_background_script(id: str, filename: str, code: str) -> str:
        """按明确的持续任务请求在仓库外写入新版 .ps1，脚本仅使用任务所需能力。
        stdout 写一个 UTF-8 JSON：无变化用 kind=silent，采集失败用 kind=failed。
        持续观察上报 kind=event, version=1, id(重试不变), source, subject,
        type(alert 或 recovered), time(带时区的 ISO 时间), facts(简短可核对的键值)。
        采集与阈值由脚本判断；只报告异常和恢复，不让脚本决定是否发通知。
        旧的定时内容投递仍可用 kind=conversation 或 notification，附 text、source、key。"""
        folder = ctx.background.directory(id)
        if Path(filename).name != filename or Path(filename).suffix.lower() != ".ps1":
            raise UserError("请提供不含目录的 .ps1 文件名。")
        if len(code) > 100000 or folder.resolve() != folder:
            raise UserError("脚本过长或任务目录无效。")
        if is_within_git_checkout(folder):
            raise UserError("请使用云仪用户数据目录。")
        folder.mkdir(parents=True, exist_ok=True)
        try:
            with (folder / filename).open("x", encoding="utf-8-sig") as output:
                output.write(code)
        except FileExistsError:
            raise UserError("请选择不同的脚本版本文件名。") from None
        return str(folder / filename)

    @agent.tool_plain
    def save_background_task(id: str, name: str, script: str, schedule: dict,
                             timeout: int = 120, delivery: str = "conversation",
                             revision: int | None = None) -> dict:
        """仅按明确的持续任务指令登记。schedule 支持 once（带时区的 at）、daily（HH:MM 的 time 与 IANA zone）、interval（seconds）。delivery 可为 silent、conversation、notification。修改时传当前 revision。"""
        return ctx.background.save(id, name, script, schedule, timeout, delivery, revision, ctx.question)

    @agent.tool_plain
    def list_background_tasks(id: str | None = None) -> dict:
        """查看后台任务。给出标识时查询最近运行及观察事件。"""
        return ctx.background.get(id)

    @agent.tool_plain
    def manage_background_task(id: str, action: str, revision: int) -> dict:
        """执行用户明确要求的 run、pause、resume 或 stop。"""
        return ctx.background.action(id, action, revision)

    @agent.tool_plain
    def request_background_secret(id: str, note: str) -> str:
        """用安全输入框授权任务专用凭据。脚本通过 YUNYI_TASK_SECRET 读取。说明来源及用途。"""
        ctx.background.directory(id)
        return request(ctx, ctx.config.item("task_secret:" + id), note)

    @agent.tool_plain(requires_approval=True)
    def remember_preference(rule: str) -> str:
        """保存一条明确的长期偏好。内容必须与用户原话一致。"""
        rule = rule.strip()
        if not rule:
            return "偏好内容为空。"
        ctx.remember(rule)
        return f"已保存偏好：{rule}"

    @agent.tool_plain
    def list_memories() -> str:
        """列出当前保存的偏好与提醒规则，含适用范围和来源消息编号。"""
        if ctx.memories is None:
            return "当前无法读取偏好。"
        return _limit(ctx.memories(), 1500)

    @agent.tool_plain(requires_approval=True)
    def revise_memory(id: int, rule: str) -> str:
        """纠正一条已有偏好，保留原值与来源。"""
        if ctx.revise_memory is None:
            return "当前无法修改偏好。"
        try:
            ctx.revise_memory(id, rule)
        except UserError as exc:
            return str(exc)
        return f"已纠正偏好 #{id}：{rule.strip()}"

    @agent.tool_plain(requires_approval=True)
    def disable_memory(id: int) -> str:
        """停用一条偏好，使依赖它的提醒与回答不再使用。"""
        if ctx.disable_memory is None:
            return "当前无法停用偏好。"
        try:
            ctx.disable_memory(id)
        except UserError as exc:
            return str(exc)
        return f"已停用偏好 #{id}"

    @agent.tool_plain
    def list_config() -> str:
        """列出配置项、当前值与影响面。凭据只显示是否已配置。"""
        if ctx.config is None:
            return "当前无法读取配置。"
        return _limit(ctx.config.snapshot(), 1500)

    @agent.tool_plain
    def request_config(item: str, note: str = "") -> str:
        """在对话里就地请求一项配置。需要凭据或改变授权边界时使用。"""
        if ctx.config is None:
            return "当前无法配置。"
        try:
            spec = ctx.config.item(item)
        except UserError as exc:
            return str(exc)
        return request(ctx, spec, note)

    @agent.tool_plain
    async def read_computer_specs() -> str:
        """只读查询本机 CPU、内存容量与当前物理内存占用率、显卡、主板和 Windows 版本，无需配置目录。"""
        return await query_computer_specs()

    @agent.tool_plain
    def request_workspace_for_task() -> str:
        """用户明确要求写入、修改文件或执行通用命令且缺目录时，暂停任务并请求配置。只读文件或查看硬件无需配置目录。"""
        if ctx.config is None or ctx.workdir or ctx.config.get("local_workspace")["configured"]:
            return "工作目录已配置或配置服务不可用。"
        with ctx.store.connect() as db:
            question = db.execute("SELECT body FROM message WHERE id=?", (ctx.question,)).fetchone()
        if question is None or question_kind(question["body"]) is not None:
            return "能力询问无需发起配置。"
        return request(ctx, ctx.config.item("local_workspace"), "提交后继续当前任务", continuation=True)

    @agent.tool_plain
    def configure_item(name: str, value: str = "") -> str:
        """修改一项配置；可无确认的项直接生效，其余项会就地请求用户确认。"""
        if ctx.config is None:
            return "当前无法配置。"
        try:
            spec = ctx.config.item(name)
        except UserError as exc:
            return str(exc)
        if spec.confirm != "direct":
            return request(ctx, spec, "由对话发起")
        result = ctx.config.set(spec.name, value)
        return "已清除" if not result["configured"] else f"已设置{spec.label}。"

    @agent.tool_plain
    def prepare_delegation(goal: str) -> str:
        """准备把复杂任务交给 Claude Code，等待用户确认工作目录。"""
        goal = goal.strip()
        if not goal:
            return "需要说明委托目标。"
        ctx.prepare_delegation(goal)
        return "已准备委托，等待用户确认工作目录。"

    @agent.tool_plain
    def move_to_trash(paths: list[str]) -> str:
        """把文件或目录移入回收站。不执行永久删除。"""
        if not paths or len(paths) > 20:
            return "一次最多处理 20 个路径。"
        if not ctx.workdir:
            return "还没有授权本地工作目录。告诉我一个目录，我发起授权。"
        root = Path(ctx.workdir).resolve()
        targets = []
        for raw in paths:
            candidate = Path(raw)
            target = (candidate if candidate.is_absolute() else root / candidate).resolve()
            if target != root and root not in target.parents:
                return f"拒绝处理工作目录之外的目标：{raw}"
            targets.append(str(target))
        try:
            send2trash(targets)
        except OSError as exc:
            return f"移入回收站失败：{exc}"
        return f"已移入回收站：{', '.join(paths)}"
