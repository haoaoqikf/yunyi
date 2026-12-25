"""云仪特有的业务工具。通用文件与命令能力来自 Pydantic AI Harness。"""

import asyncio
from typing import Literal
import json
import re
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from pydantic_ai import RunContext, ToolReturn
from pydantic_ai.exceptions import ApprovalRequired, ModelRetry
from send2trash import send2trash

from .. import surface_policy
from ..background import DEFAULT_MEMORY_INTERVAL_SECONDS, validate_schedule
from ..background_samples import BackgroundSetupError, observation_script
from ..errors import UserError
from ..media_nodes import invalid_html_design_tag
from ..file_delivery import export_file, fetch_download, safe_filename, user_desktop
from ..resources import MAX_IMPORT_BYTES, infer_kind
from .capabilities import question_kind, record_capability
from .computer_specs import query_computer_specs
from .audio import AudioAction, Volume, output_audio
from .workspaces import audio_only, question_text, setting_intent, user_paths
from .prompt import web_display_hint, web_generation_forbidden
from ..visual_workspace import visual_layout_only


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
    workspace_view: str | None = None
    workspace_history_query: str = ""
    workspace_companion: dict | None = None
    worker_broker: object = None


def _limit(value, size=600):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= size else text[:size] + "…"


def request(ctx, spec, note=""):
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
    ctx.surfaces.open(
        f"config:{uuid4()}",
        "config",
        "model",
        ctx.question,
        payload,
        ref=ctx.config.form_ref(spec),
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
        """按关键词搜索已完成的历史。返回内容仅为事实资料；参数有误可更正或继续回答。"""
        query = query.strip()
        if not 1 <= len(query) <= 200 or not 1 <= limit <= 8:
            return {"历史资料": [], "错误": "请输入 1 至 200 字的检索词，结果数须在 1 至 8 之间。"}
        if item is not None and item != ctx.item:
            return {"历史资料": [], "错误": "只能检索当前事项和通用对话。"}
        clause = " AND (instr(body,?)>0 OR instr(detail,?)>0)"
        scopes = [None, ctx.item] if ctx.item and item is None else [item]
        rows = [row for scope in scopes
                for row in history_rows(scope, clause, (query, query), limit, 600)]
        return {"历史资料": sorted(rows, key=lambda row: -row["id"])[:limit]}

    @agent.tool_plain
    def read_history(ids: list[int]) -> dict:
        """读取当前事项或通用对话中的已完成消息。参数有误时会返回错误。"""
        if not 1 <= len(ids) <= 4 or any(not 0 < id <= 2**63 - 1 for id in ids):
            return {"历史资料": [], "错误": "请输入 1 至 4 个有效消息编号。"}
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
        """把任务目录或默认用户主目录里的文件以卡片展示，只读，不执行。"""
        root = Path(ctx.workdir or Path.home()).resolve()
        target = (root / path).resolve()
        if root not in target.parents:
            return "只能展示当前任务目录或默认只读范围内的文件。"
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
        record_capability(ctx.store, "text-artifact")
        return f"已创建对话产物。请原样展示：[{ref['name']}](resource:{ref['id']}/{ref['version']})"

    async def prepare_web_artifact(_run, definition):
        return None if visual_layout_only(question_text(ctx.store, ctx.question)) else definition

    @agent.tool_plain(prepare=prepare_web_artifact)
    def create_web_artifact(
        name: str, html: str, previous_id: str | None = None, previous_version: int = 1,
        assets: dict[str, str] | None = None,
        inline_visual: bool = False, for_panel: bool = False,
    ) -> ToolReturn[str]:
        """将自包含 HTML 交付到当前回答，无需目录。默认只提供打开入口；紧凑演示才建议 inline_visual=true；若 HTML 将作为递归布局叶节点，for_panel=true，仅登记，不独立自动运行。
        for_panel=true 时复用宿主自动注入的视觉令牌；下面的 yy-* 全是 CSS class，而非自定义标签。例如 <div class="yy-stack"><button class="yy-primary">加一</button></div>。使用 yy-stack/yy-row/yy-grid/yy-card、
        yy-title/yy-heading/yy-text/yy-caption/yy-metric、yy-button/yy-primary、yy-accent/yy-positive/yy-negative/yy-warning；主按钮使用 yy-primary，不自行重写通用按钮、字体、全局配色和卡片 CSS。
        body 透明，不重复外部标题、导航和卡片边界，场景背景放入画布或内部元素。Canvas/WebGL 用 window.yunyiDesign.color('--data-primary') 获取真实颜色，
        监听 yunyi:theme 重绘，不重置用户参数；独立打开源码时提供 CSS/JS 后备样式。普通独立网页保留自身样式。
        修改已有的对话网页时，使用原资源链接中的 ID 和版本；原版本保留。
        name 只传文件名，绝对不能传路径。assets 可选，用文件名映射同目录 CSS 或
        JavaScript 等文本内容，核心自动打包。返回的 Markdown 链接原样写入回答；如需递归混排，亦可将 resource:UUID/版本原样用作 html.resource，不重复附链接。
        """
        if ctx.resources is None or ctx.run is None:
            return ToolReturn("当前无法创建网页产物。", metadata={"yunyi_tool_failed": True})
        try:
            requested = question_text(ctx.store, ctx.question)
            if visual_layout_only(requested):
                raise UserError("本轮是重排应用内界面，请用已登记的图形组件，不创建网页文件。")
            if web_generation_forbidden(requested):
                raise UserError("用户本轮不允许生成网页。")
            if for_panel and len(html) <= MAX_IMPORT_BYTES:
                invalid_tag = invalid_html_design_tag(html)
                if invalid_tag:
                    raise ModelRetry(
                        f"<{invalid_tag}> 不是可用组件标签。yy-* 是 CSS class，"
                        "使用原生 <div class=\"yy-stack\">、<span class=\"yy-metric\">、"
                        "<button class=\"yy-primary\">，保留交互与键盘语义，然后重新登记。"
                    )
            preference = web_display_hint(requested)
            ref = ctx.resources.register_web_artifact(
                ctx.run, name, html, previous_id=previous_id, previous_version=previous_version,
                assets=assets, inline_visual=False if for_panel else (inline_visual if preference is None else preference),
            )
        except UserError as exc:
            return ToolReturn(str(exc), metadata={"yunyi_tool_failed": True})
        record_capability(ctx.store, "web-artifact")
        return ToolReturn(f"已生成网页。请原样展示：[{ref['name']}](resource:{ref['id']}/{ref['version']})，或作为 html 节点的 resource 引用参与编排，二者选一。")

    def user_delivery_folder(body):
        # 最后一个明确、肯定说出的系统落点获胜，否定句不是授权。
        target = None
        for clause in re.split(r"[，,。；;！？!?]", body):
            for match in re.finditer(
                r"(?:放|存|下载|导出|改|换|移)(?:到|在|上|进|去)?(?:系统)?(桌面|下载(?:目录|文件夹))", clause,
            ):
                if re.search(r"(?:不要|不用|不必|别|不想).{0,6}$", clause[:match.start()]):
                    continue
                target = "桌面" if match.group(1) == "桌面" else "下载目录"
        return target

    def delivery_folder(folder):
        saved = ctx.config.get("download_directory")["value"] if ctx.config else ""
        if folder is None:
            return Path(saved) if saved else None
        body = question_text(ctx.store, ctx.question)
        if folder in ("桌面", "desktop"):
            if user_delivery_folder(body) != "桌面":
                raise UserError("只有用户明确把桌面指定为本次落点时才使用桌面。")
            return user_desktop().resolve(strict=True)
        if folder in ("下载", "下载目录", "downloads"):
            if user_delivery_folder(body) != "下载目录":
                raise UserError("只有用户明确指定系统下载目录时才覆盖默认落点。")
            return None
        default_project = ctx.config.get("local_workspace")["value"] if ctx.config else ""
        roots = [Path(value) for value in (ctx.workdir or default_project, saved) if value]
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
            ref=f"{ref['id']}/{ref['version']}", state="已完成",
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
    def redeliver_last(folder: str, filename: str | None = None) -> str:
        """用户用“改放到桌面”等话纠正最近一次交付时，用已经保存的资源新导出一份。
        folder 取用户明确指定的“桌面”“下载目录”或已授权目录，不重新下载、不删除旧文件。
        如果前一次同时交付多个文件，filename 必须是用户明确指定的原文件名。"""
        try:
            body = question_text(ctx.store, ctx.question)
            if not re.search(r"放|存|改|换|移|到|导出", body) or setting_intent(body):
                raise UserError("重新交付需要用户在本轮明确指定新的落点。")
            if filename is not None and filename not in body:
                raise UserError("只能用用户本轮明确说出的文件名选择先前产物。")
            if folder not in ("桌面", "desktop", "下载", "下载目录", "downloads"):
                if not any(str(path).casefold() == str(Path(folder)).casefold() for path in user_paths(body)):
                    raise UserError("只能使用用户本轮明确指定的目录。")
            directory = delivery_folder(folder)
            with ctx.store.connect() as db:
                candidates = db.execute(
                    """SELECT s.ref, s.payload FROM surface s JOIN message m ON m.id=s.message
                       WHERE s.origin='file-delivery' AND s.kind='file' AND s.ref IS NOT NULL
                       AND (m.item=? OR (m.item IS NULL AND ? IS NULL))
                       AND s.message=(SELECT MAX(s2.message) FROM surface s2 JOIN message m2 ON m2.id=s2.message
                           WHERE s2.origin='file-delivery' AND s2.ref IS NOT NULL AND s2.message<?
                           AND (m2.item=? OR (m2.item IS NULL AND ? IS NULL)))""",
                    (ctx.item, ctx.item, ctx.question, ctx.item, ctx.item),
                ).fetchall()
            if filename:
                candidates = [r for r in candidates if json.loads(r["payload"]).get("name") == filename]
            if not candidates:
                raise UserError("没有找到可重新交付的最近文件。")
            if len(candidates) != 1:
                names = "、".join(json.loads(r["payload"]).get("name", "") for r in candidates[:8])
                raise UserError(f"刚才交付了多个文件，请告诉我是哪个：{names}。")
            resource_id, version = candidates[0]["ref"].rsplit("/", 1)
            ref = ctx.resources.metadata(resource_id, int(version))
            if not ctx.resources.allowed(ref["id"], ref["version"]):
                raise UserError("先前文件已不可用，未重新下载。")
            data = ctx.resources.read(ref["id"], ref["version"])
            ctx.resources.attach_run(ctx.run, ref["id"], ref["version"])
            return deliver(ref, data, ref["name"], directory)
        except (OSError, UserError) as exc:
            return str(exc) if isinstance(exc, UserError) else "新的交付目录不可用；原文件保留。"

    @agent.tool_plain
    def share_resource(path: str, name: str | None = None, paragraph: int | None = None) -> str:
        """把本地文件登记为回答里的资源。图片和视频会内嵌在回答中，文档、代码、PDF 和网页可从原消息打开。UTF-8 的 TXT 可填已核对的段落编号，空行分段，从 1 开始。返回的 Markdown 链接要原样写进回答；图片也可将其中的 resource:UUID/版本原样作为 image.resource 参与面板编排。"""
        if ctx.resources is None or ctx.run is None:
            return "当前无法登记资源。"
        try:
            ref = ctx.resources.register_path(
                path, workdir=ctx.workdir, source="assistant", run=ctx.run, name=name,
            )
        except UserError as exc:
            return str(exc)
        marker = "!" if ref["kind"] in ("image", "video") else ""
        location = ""
        if paragraph is not None:
            if not ctx.resources.has_text_paragraph(ref, paragraph):
                return "已登记文件，但指定段落不存在或不适用；请不要引用错误段落。"
            location = f"#p{paragraph}"
        link = f"{marker}[{ref['name']}](resource:{ref['id']}/{ref['version']}{location})"
        return f"已登记资源。请在回答里原样使用这个链接：{link}" + (" 或在 image 节点中引用同一资源，不重复展示。" if ref["kind"] == "image" else "")

    @agent.tool_plain
    async def configure_background_task(
        name: str, schedule: dict | None = None, delivery: str = "conversation", timeout: int = 120,
        code: str | None = None, observation: str | None = None,
        threshold: float | None = None, task_id: str | None = None, revision: int | None = None,
        result_contract: Literal["report","observation","reminder","custom"] | None = None,
        sample_result: dict | None = None,
    ) -> dict:
        """只按用户明确要求创建或修改一个后台任务，无需填写任意路径。
        schedule: interval/seconds、daily/time( HH:MM )/zone(IANA)、once/at(带时区)；
        delivery: silent / conversation / notification。仅修改既有任务才传 task_id 和当前 revision。
        一般任务传入完整 PowerShell code，登记后按计划运行，不自动试跑；stdout 只写一个 UTF-8 JSON。
        新建周期日报使用 result_contract=report；成功输出 {"kind":"report","text":"正文","source":"数据源"}。
        程序负责计划时刻去重键、投递方式。不要把日报写成 event/report。
        监控用 observation 契约，简单提醒用 reminder，通用任务用 custom。新任务同时提供
        无敏感内容的成功样例 sample_result，登记前使用同一运行时校验器。
        观察可上报 kind=event, version=1, id(重试不变), source, subject, type(alert/recovered),
        time(ISO 带时区), facts；无变化用 kind=silent，采集失败用 kind=failed。
        对于明确要求物理内存阈值监控，传 observation=physical_memory 和 threshold 百分比，
        不传 code。只在新建且用户没指定采样频率时省略 schedule；默认每 60 秒检查。
        其他任务必须明确填写 schedule；用户指定的频率不得省略或改写。
        云仪为内存监控生成只读脚本并立即试采。返回实际登记的 schedule 和 first_sample；
        首采未完成不能报成功。"""
        existing = ctx.background.setup_result(ctx.question)
        if existing is None:
            first_sample = observation is not None
            if first_sample:
                if code is not None:
                    raise BackgroundSetupError("检查计划失败：只读监控不要同时提交自定义脚本。")
                code = observation_script(observation, threshold, question_text(ctx.store, ctx.question))
                result_contract = "observation"
                sample_result = {"kind":"event","version":1,"id":"sample","source":"local-device","subject":"physical-memory",
                    "type":"alert","time":"2000-01-01T00:00:00Z","facts":{"usage_percent":90,"threshold_percent":threshold}}
                if schedule is None and task_id is None and revision is None:
                    schedule = {"kind": "interval", "seconds": DEFAULT_MEMORY_INTERVAL_SECONDS}
            elif threshold is not None:
                raise BackgroundSetupError("检查计划失败：阈值参数只用于受支持的只读监控。")
            elif result_contract is None or sample_result is None:
                raise ModelRetry("新建或修改自定义后台任务必须提交 result_contract（report/observation/reminder/custom）与无敏感信息的成功 sample_result。日报成功样例：{\"kind\":\"report\",\"text\":\"天气摘要\",\"source\":\"天气数据源\"}。保留用户原定任务目标和计划。")
            try:
                schedule = validate_schedule(schedule)
                if first_sample and schedule["kind"] == "once":
                    raise UserError("持续监控只接受间隔或每日计划。")
            except UserError as exc:
                # Malformed model arguments are recoverable before any script or task is written.
                raise ModelRetry(
                    f'{exc} 请按原请求修正计划。间隔格式为 {{"kind":"interval","seconds":整数}}。'
                    "只有新建内存监控且用户未指定频率时才省略 schedule；"
                    "若用户指定的计划本身不受支持，说明限制，不要改成别的频率。"
                ) from None
            try:
                existing = await asyncio.to_thread(
                    ctx.background.configure, ctx.question, name, code, schedule, timeout, delivery,
                    target=task_id, revision=revision, first_sample=first_sample,
                    result_contract=result_contract, sample_result=sample_result,
                )
            except BackgroundSetupError as exc:
                if str(exc).startswith(("结果契约校验失败：","登记任务失败：PowerShell 脚本语法检查失败")):
                    raise ModelRetry(str(exc) + " 请修正脚本输出及对应的成功样例，保持用户原定计划。") from None
                raise
        # 不让模型提前宣布试采成功。只读验证等待有界，极慢或槽位占满时仍已登记。
        deadline = asyncio.get_running_loop().time() + 15
        while existing["first_sample"] and existing["first_sample"]["state"] in {"待采样", "运行中"}:
            if asyncio.get_running_loop().time() >= deadline:
                break
            await asyncio.sleep(0.2)
            existing = ctx.background.setup_result(ctx.question)
        return existing

    @agent.tool_plain
    def list_background_tasks(id: str | None = None) -> dict:
        """查看后台任务。列表包含最近故障阶段和诊断；给出标识时查询最近运行、观察及修复记录。"""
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
        try:
            ctx.remember(rule)
        except UserError as exc:
            return str(exc)
        return f"已保存基础记忆：{rule}"

    @agent.tool_plain
    def list_memories(after_id: int = 0, include_inactive: bool = False) -> dict:
        """按编号列出当前基础记忆，含来源与适用范围；需要后续条目用 next_after。旧版本只在用户要求时查。"""
        if ctx.memories is None:
            return {"error": "当前无法读取基础记忆。"}
        eligible = sorted((row for row in ctx.memories()
                           if row["id"] > after_id and (row["enabled"] or include_inactive)
                           and row["item"] in (None, ctx.item)), key=lambda row: row["id"])
        result = eligible[:12]
        return {"items": result, "next_after": result[-1]["id"] if len(eligible) > len(result) else None}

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
        if item in {"local_workspace", "download_directory"} and not setting_intent(question_text(ctx.store, ctx.question)):
            return "本轮没有要长期更改目录的明确指令；不要弹目录配置，请使用任务落点或在对话澄清目标。"
        try:
            spec = ctx.config.item(item)
        except UserError as exc:
            return str(exc)
        return request(ctx, spec, note)

    @agent.tool_plain
    async def read_computer_specs() -> str:
        """只读查询本机 CPU、内存容量与当前物理内存占用率、显卡、主板和 Windows 版本，无需配置目录。"""
        if ctx.worker_broker is not None:
            from ..remote_execution import worker_call
            result = await worker_call(ctx.worker_broker, "computer_specs.query", {})
        else:
            result = await query_computer_specs()
        record_capability(ctx.store, "computer-specs")
        return result

    @agent.tool_plain
    async def control_output_audio(action: AudioAction, volume: Volume | None = None) -> dict:
        """查看或调整 Windows 默认播放设备的音量/静音，不需要项目目录。
        “打开电脑声音”“取消静音”用 unmute；设定具体百分比才用 set_volume。"""
        if action != AudioAction.STATUS and not audio_only(question_text(ctx.store, ctx.question)):
            raise UserError("只有用户本轮明确要求调整本机声音时才操作。")
        if ctx.worker_broker is not None:
            from ..remote_execution import worker_call
            return await worker_call(ctx.worker_broker, "audio.control", {"action":action.value, "volume":volume})
        return await asyncio.to_thread(output_audio, action, volume)

    @agent.tool_plain
    def request_workspace_for_task() -> str:
        """报告任务缺少明确目标，不打开配置卡，也不保存长期目录。"""
        if ctx.workdir:
            return "当前任务目录已选定，请直接继续。"
        return "没有必须先填的工作目录。无路径的系统操作和交付用内置工具；若项目确实不明确，在对话里问项目名，不要让用户配置默认目录。"

    @agent.tool_plain
    def configure_item(name: str, value: str = "") -> str:
        """修改一项配置；可无确认的项直接生效，其余项会就地请求用户确认。"""
        if ctx.config is None:
            return "当前无法配置。"
        try:
            spec = ctx.config.item(name)
        except UserError as exc:
            return str(exc)
        if spec.name in {"local_workspace", "download_directory"} and not setting_intent(question_text(ctx.store, ctx.question)):
            return "默认目录只能按用户明确的长期指令更改。"
        if spec.confirm != "direct":
            return request(ctx, spec, "由对话发起")
        result = ctx.config.set(spec.name, value)
        return "已清除" if not result["configured"] else f"已设置{spec.label}。"

    @agent.tool_plain
    def prepare_delegation(goal: str) -> str:
        """用户明确要求使用 Codex、Claude Code 或把工作委托给执行器时，准备具体目标。等待用户确认执行器和工作目录；普通问答或普通编程请求直接完成，不自动准备委托。"""
        goal = goal.strip()
        if not goal:
            return "需要说明委托目标。"
        ctx.prepare_delegation(goal)
        return "已准备委托，等待用户确认执行器和工作目录。"

    @agent.tool_plain
    async def move_to_trash(paths: list[str]) -> str:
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
            if ctx.worker_broker is not None:
                from ..remote_execution import worker_call
                await worker_call(ctx.worker_broker, "workspace.trash", {"root":str(root), "read_only":False, "targets":targets})
            else:
                await asyncio.to_thread(send2trash, targets)
        except OSError as exc:
            return f"移入回收站失败：{exc}"
        return f"已移入回收站：{', '.join(paths)}"
