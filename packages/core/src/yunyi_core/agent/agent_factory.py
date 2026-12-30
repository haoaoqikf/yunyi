"""按本轮预算、授权与输出约束装配 Pydantic AI Agent。"""
import logging
import re
from pathlib import Path

from pydantic_ai import Agent, DeferredToolRequests, RunContext, ModelRetry, ToolOutput
from pydantic_ai.capabilities import WindowsWorkspace

from .output_recovery import OutputRecovery
from .known_data import known_data
from .metrics import metric_output, public_metric_source, requested_operations
from .trust import ToolTrust
from .web import web_capabilities
from .workspaces import question_text

from ..answer_page import ANSWER_PAGE_GUIDANCE, independent_topic_request, page_guidance
from ..components import MAX_COMPONENTS
from ..errors import UserError
from ..replies import (
    INTERACTIVE_PANEL_UNAVAILABLE, LITERAL_REQUEST, panel_fallback, parse_reply,
    replace_missing_visual, wire_with_components,
)
from ..workspace_views import register_workspace_view
from ..visual_workspace import visual_layout_only
from ..visual_reply import DEFINITION, OUTPUTS, OUTPUT_NAMES, project_visual
from ..viewport import question_viewport
from . import tools
from .desktop_composition import DESKTOP_COMPOSITION_GUIDANCE, desktop_viewport_guidance
from .visual_delivery import (
    TERMINAL_VISUAL_GUIDANCE, THIN_VISUAL_GUIDANCE, terminal_visual_output,
    CHART_STYLE_GUIDANCE, FIGURE_PLACEMENT_GUIDANCE, MATRIX_GUIDANCE, SEMANTIC_VISUAL_GUIDANCE, WEB_GUIDANCE, VisualTurn,
    choose_missing_visual, diagram_blocks, no_visual_requested,
    recover_visual, register_visual_delivery, register_visual_workspace, repair_diagram,
)
from .chart_group import chart_group_output, chart_group_size, required_chart_source
from .prompt import (
    PANEL_ARCHITECTURE_FLOW, PANEL_COMPARISON, PANEL_CONTROLS, PANEL_FOCUS, VISUAL_FOCUS,
    external_data_forbidden, named_visual_guidance, requested_native_visuals,
    requests_visual_delivery, requests_panel_controls, web_generation_forbidden,
)

from .output_validation import discard_conflicting_tables, linked_metrics, required_nodes, visual_nodes, walk_layout
from .workspace_dispatch import ScopedFileSystem, ScopedShell

COMMAND_TIMEOUT = 60.0
OUTPUT_CHARS = 8000


def build_agent(
    runtime, model, ctx, workdir, run, *, compact=False, inquiry=False, visual=False,
    audio_task=False, native_panel=False, read_only=False, read_target="", typed_kind=None,
    workspace_dispatch=None, write_tools=None, panel_followup=None, visual_budget=None, cancellation_token=None,
    on_retry=None, on_preserve=None, prior_conversation=None, visual_turn=None, panel_series_followup=False,
):
    if typed_kind:
        name = OUTPUT_NAMES[typed_kind]
        # 兼容网关不继承 OpenAI 的严格能力承诺；所有供应商都经本地强校验。
        base_url = str(getattr(getattr(model, "wrapped", model), "base_url", ""))
        strict = base_url.startswith("https://api.openai.com/")

        def validated_visual(value):
            try:
                return project_visual(typed_kind, value.model_dump(), complete=True)
            except ValueError as exc:
                raise ModelRetry(str(exc) + "。请只重新提交完整图形参数。") from exc

        presentation = ToolOutput(OUTPUTS[typed_kind], name=name, description=DEFINITION[typed_kind],
                                  max_retries=1, strict=strict)
        agent = Agent(model, output_type=presentation, instructions=(
            f"你是云仪。用 {name} 交付用户要的可视化，不调用执行工具，不输出源码。"
            + DEFINITION[typed_kind] + ("先用 body 给一句总体判断；图旁用 explanation 交付具体解读：仅一句图注用 note；多步骤、分支或证据用 2～3 个带标题的 points。仅作图留空。tail 保留不同主题的分析和来源，不重复图旁解释。"
                                         if typed_kind in {"flow", "line", "bar", "table"} else "")
            + ANSWER_PAGE_GUIDANCE
            + "\n这里用可选 answer_page 参数传同样的 regions 与 presentation（排在 body 后），不要在正文抄写标记。"
            + (desktop_viewport_guidance(question_viewport(runtime.store, ctx.question)) if ctx else "")
            + ("\n本题有多个独立分析主题，用 sections 逐条交付；answer_page 直接用 v1 代表唯一图，t1 起每节依次编号；把 v1 和 t1 放进 main，其余主题用 cards，share 用 4 到 8 的整数。sections 只包含用户明确要求逐项分析的主题，不能把共通读法、图表观测或综合结论另立一节；这些写入 body 或 explanation。不要猜图名、不要把各主题改写成列表或重复到 tail。"
               if typed_kind in {"flow", "line", "bar", "table"} and ctx and independent_topic_request(question_text(runtime.store, ctx.question)) else "")
        ), capabilities=[OutputRecovery(on_retry)])

        @agent.output_validator
        def validate_visual(value):
            validated_visual(value)
            return value

        return agent
    shell = None
    if write_tools is None:
        write_tools = not compact
    if not inquiry and not compact and not audio_task and not read_only and write_tools:
        shell = ScopedShell(default_timeout=COMMAND_TIMEOUT, max_output_chars=OUTPUT_CHARS,
                            dispatch=workspace_dispatch)
    capabilities = [OutputRecovery(on_retry), ToolTrust(
        runtime.trust, run, workdir, shell, read_only=read_only, read_target=read_target,
        workspace_dispatch=workspace_dispatch,
    )]
    requested = question_text(runtime.store, ctx.question) if not inquiry else ""
    no_external = external_data_forbidden(requested)
    visual_turn = visual_turn if visual_turn is not None else VisualTurn()
    if not inquiry and not compact and not no_external:
        capabilities.extend(web_capabilities(on_verified_series=visual_turn.record_public_series))
    if not inquiry and not compact:
        root = str(Path.home()) if workspace_dispatch else workdir or str(Path.home())
        if runtime.worker_broker is not None:
            from ..remote_execution import remote_workspace
            from .remote_workspace_capability import RemoteWorkspaceCapability
            workspace_provider = RemoteWorkspaceCapability(workspace=remote_workspace(runtime.worker_broker, root, read_only))
        else:
            workspace_provider = WindowsWorkspace(root)
        capabilities.extend([
            workspace_provider,
            ScopedFileSystem(root_dir=None if read_only else "/", max_read_chars=OUTPUT_CHARS,
                             read_only=read_only or not write_tools,
                             dispatch=workspace_dispatch),
        ])
    if shell is not None:
        capabilities.append(shell)
    def wants(words):
        return any(word in requested and not any(
            f"{prefix}{word}" in requested for prefix in ("不要", "无需", "不用")
        ) for word in words)
    has_controls = requests_panel_controls(requested) or wants(("滑杆", "滑块", "滑条", "调参数", "联动"))
    has_controls = has_controls or panel_series_followup or bool(panel_followup and panel_followup["interactive"])
    targets = requested_native_visuals(requested)
    if not targets and panel_followup:
        targets = requested_native_visuals(panel_followup["原问题"])
    semantic_visual = not (inquiry or visual or audio_task or LITERAL_REQUEST.search(requested))
    viewport_notes = desktop_viewport_guidance(question_viewport(runtime.store, ctx.question)) if semantic_visual else ""
    if semantic_visual and prior_conversation is not None:
        visual_turn.restore(prior_conversation)

    flexible_visual = requests_visual_delivery(requested) and not targets and not has_controls and not visual
    allow_visual_web = flexible_visual and not visual_layout_only(requested) and not web_generation_forbidden(requested) and visual_budget is not None

    diagram_kinds = {kind for node, kind in targets if node == "diagram"}
    diagram_web_allowed = not visual_layout_only(requested) and not web_generation_forbidden(requested) and not (
        panel_followup and web_generation_forbidden(panel_followup["原问题"])
    )
    target_guidance = (
        named_visual_guidance(targets[0]) if len(targets) == 1 else
        "\n同一条回答需保留这些图形类型：" + "、".join(
            f"{kind}({node})" if kind else node for node, kind in targets
        ) + "；不要以一种图代替另一种。" if targets else ""
    )
    validates_comparison = {("chart", "bar"), ("chart", "line"), ("table", None)} <= set(targets)
    if validates_comparison:
        target_guidance += PANEL_COMPARISON
    if {("diagram", "architecture"), ("diagram", "flow")} <= set(targets):
        target_guidance += PANEL_ARCHITECTURE_FLOW
    small_window = visual_budget is not None and visual_budget.window <= 65536
    thin_visual = small_window and not (
        native_panel or targets or has_controls or requests_visual_delivery(requested)
        or visual_layout_only(requested)
    )
    semantic_guidance = (
        "\n简单问题直接答。图比文字更清楚时可用 deliver_visual；定量图先核对数据，定性机制用有据可依的原生流程图；多图共享数据时批量交付，不凑数。明确只要文字就不出图；只有独立短摘要、风险或方案比较才用带标题的文字卡，长文用正文。独立图默认阅读宽，禁止按图数拉宽整篇。"
        + FIGURE_PLACEMENT_GUIDANCE
        if small_window else SEMANTIC_VISUAL_GUIDANCE
    ) + CHART_STYLE_GUIDANCE + viewport_notes
    group_size = chart_group_size(requested) if (
        semantic_visual and not (compact or has_controls or no_visual_requested(requested))
        and not re.search(r"明细表|数据表|饼图|散点图|流程图|桑基图|热力图|箱线图|瀑布图|面积图|雷达图|矩阵图", requested)
        and all(node == "chart" and kind in ("line", "bar") for node, kind in targets)
    ) else 0
    use_group = group_size != 0
    explicit_batch_source = required_chart_source(requested) if use_group else ""
    outputs = [str, DeferredToolRequests]
    terminal_visual = (semantic_visual and thin_visual and visual_budget.window <= 8192
                       and not no_visual_requested(requested))
    if terminal_visual:
        outputs.append(terminal_visual_output(visual_turn))
    metric_operations = requested_operations(requested) if (
        not inquiry and not compact and not visual and not no_external and not native_panel
        and not use_group and not targets and not has_controls and not audio_task
        and not LITERAL_REQUEST.search(requested)
    ) else set()
    # This adapter reads annual series. Do not infer that unrelated
    # indicators/aggregates are additive just because they share a unit.
    metric_sources = public_metric_source(requested) if metric_operations == {"yoy"} else ()
    if len(metric_sources) != 1:
        metric_sources = ()
    if metric_sources:
        outputs.append(metric_output(visual_turn, metric_sources, metric_operations, request=requested))
    # Offer a one-response finish for semantic multi-chart answers as
    # well as explicitly counted groups. Ordinary prose remains a valid
    # final output; there is no separate classifier or chart planner.
    semantic_group = (semantic_visual and not (use_group or compact or small_window or native_panel
                      or has_controls or targets or no_visual_requested(requested)
                      or re.search(r"https?://", requested)))
    if (no_external and not has_controls and not native_panel and not read_only
            and panel_followup is None and prior_conversation is None and (provided := known_data(requested))
            and group_size == 3
            and not (runtime.resources and runtime.resources.for_message(ctx.question))):
        # The complete data is already in this question; retain model reasoning
        # and the regular chart output/recovery without unrelated tool schemas.
        visual_turn.batch_evidence = provided
        return Agent(model, output_type=[
            str, chart_group_output(visual_turn, 3, targets, on_preserve, requested, provided=provided),
        ], instructions=(
            "你是云仪。只按本轮材料中的年度、原始数值与单位分析；不要估算或扩充数据。"
            "用 deliver_chart_group 一次交付独立的三张图和分析，保留材料中各指标的原始名称。"
            "每张图通过 metric 引用原样指标名；不用重复生成数值和坐标。响应用户指定的标题、配色与排版。"
            "分析用 summary 写首屏判断：一句、不超过 45 字，像标题一样直接给判断，不罗列数值也不加「总结：」，sections 明确选择 skeleton：指标同权用 comparison，重点分析一个指标用 focus（该指标第一，最能佐证的图第二）；不要为这两种常规构图手写 placements。summary 像报告标题一样直接给关键判断，不复述图名；focus 用 takeaway 写主判断，有多个需要解释的主图证据时用带小标题的 points，insights 不重复主图旁的解释。数据只反映同现变化时，点明缺少哪类证据，勿断言原因。长分析留在 explanation。仅画图时允许省略 sections。"
            + target_guidance + CHART_STYLE_GUIDANCE + DESKTOP_COMPOSITION_GUIDANCE + viewport_notes
            + ANSWER_PAGE_GUIDANCE + "\n用 deliver_chart_group 的 answer_page 参数交付 regions 与 presentation，不抄写标记。分析默认给 t0 headline；有确切改善或风险时，为对应章节的 takeaway 选择 positive 或 adverse 等语义色；同权图文用一致材质。"
        ), capabilities=[OutputRecovery(on_retry)])
    if use_group or semantic_group:
        outputs.append(chart_group_output(
            visual_turn, group_size if use_group else None, targets, on_preserve, requested,
            automatic=semantic_group,
        ))
    agent = Agent(
        model,
        output_type=outputs,
        # 配置摘要只描述状态与影响面，凭据由核心单独判定是否已配置。
        instructions=(
            runtime.instructions(compact, small_window=small_window)
            + ("\n本轮严格只读：不写文件、不运行通用命令。从用户目标范围读取真实文件后回答，"
               "目录分析优先查看 README 和项目清单；如果用户指定文件，先读该文件。"
               "不要求用户配置目录或授权写入。"
               + (f"只可读取这一文件：{Path(read_target).name}。" if read_target else "")
               if read_only else "")
            + (PANEL_FOCUS + target_guidance + (PANEL_CONTROLS if has_controls else "") if native_panel
               else VISUAL_FOCUS if visual and not compact else "")
            + (MATRIX_GUIDANCE if not inquiry and not visual and (not small_window or native_panel or targets) else "")
            + (WEB_GUIDANCE if allow_visual_web else "")
            + ((TERMINAL_VISUAL_GUIDANCE if terminal_visual else
                 THIN_VISUAL_GUIDANCE if thin_visual else semantic_guidance) if semantic_visual else "")
            + (page_guidance(small_window) + viewport_notes if semantic_visual else "")
            + ("\n整页计划作为同一个面板 JSON 的 answer_page 字段提交（紧接 body），不要另写 HTML 注释。"
               "v1 指首个已交付面板，tail 承载其余同级 ## 文字节，简单单面板可省略额外说明。"
               if native_panel else "")
            + ("\n此轮必须保留用户明确请求的每个交互原语。直接输出裸 JSON {body,component}；"
               "带 state 的动态面板不能通过静态 deliver_visual 工具交付，禁止改成 HTML。"
               "输入节点只写 type/bind/可选外观；日期 mode=date、日期时间 mode=datetime、日期区间 mode=range，"
               "按钮只写 type/label/action/可选外观。核对 layout.children 中每个要求的节点实际存在。"
               if native_panel and requests_panel_controls(requested) else "")
            + runtime._web_research_instructions(requested, compact, inquiry, small_window)
            + ("\n本轮只用本轮或已有登记数据，不搜索、不抓取公开网页，也不要用终端联网。" if no_external else "")
            + ("\n用户指定了用于统计的公开接口。真实读取后，若请求是该数据的独立计算，"
               "用 deliver_metric 交付，程序负责计算与引用；未取到或无法核对则说明，不能自行估算。"
               if metric_sources else "")
            + ("\n正文型问题直接回答；有三个或四个不同的、各自有可核对时间点或分类的数值指标需要比较时，"
               "首选 deliver_chart_group 一次交付总结与所有指标的独立图；分析题用 sections 明确组织图文；使用 composition 安排首屏主体和辅助证据；只在信息同权时对称。长分析放在证据后。不要把不同单位或量级塞在同一张图。"
               "只使用提供或读到的观测，百分数保留原尺度；简单解释、一两张图、数据不足、明确只用文字时不要用此输出。"
               "若先排过占位或已交部分图，使用 deliver_visual 补原位置，不用此输出。"
               if semantic_group else "")
            + (f"\n有足够核验数据后，直接以 deliver_chart_group 最终输出一次交付 {group_size or '2–4'} 张统计图及正文；"
               "分析须填写 sections；需要组织整屏时优先用 composition，详细分析放在证据后。只画图可省略 sections。"
               "分析用 answer_page 同时交付 regions 与 presentation，不抄写标记；为 summary 声明 t0 headline，并在实际有风险或改善的主题上选择 tone。不要先逐图调用工具，也不要重复取数。确实没有数据就用文字说明。"
               if use_group else "")

        ),
        capabilities=capabilities,
    )
    tools.register(agent, ctx, history_only=compact or inquiry)
    if semantic_visual and not explicit_batch_source and not terminal_visual:
        register_visual_delivery(agent, visual_turn, request=requested, resources=runtime.resources,
                                 run=run, question=ctx.question, budget=visual_budget, token=cancellation_token, targets=targets,
                                 diagram_web_allowed=diagram_web_allowed, thin=thin_visual)
        if not small_window and not native_panel and not has_controls and not use_group:
            register_visual_workspace(agent, visual_turn, requested)

    if not (inquiry or compact or audio_task):
        register_workspace_view(agent, ctx, requested, runtime.store)
    if not inquiry and not visual and not LITERAL_REQUEST.search(requested):
        required = required_nodes(requested, wants, native_panel, panel_followup, panel_series_followup)

        def missing_from(nodes):
            candidates = set(nodes)
            missing = required.difference(kind for kind, _ in candidates)
            for node, kind in set(targets).difference(candidates):
                missing.add(f"requested_kind:{kind or node}")
            return missing

        previous = partial_retry = None
        expected_sliders = expected_metrics = 0

        @agent.output_validator
        async def require_panel(output_ctx: RunContext, output):
            # 只让模型补一次缺失结构。第二次仍不完整，就保留有效文字，不吞整条回复。
            nonlocal previous, partial_retry, expected_sliders, expected_metrics
            if not isinstance(output, str) or visual_turn.group_finished:
                return output
            issues, offered, rejected = [], [], []
            try:
                body, parts, sources = parse_reply(output, requested, issues=issues, offered=offered, rejected=rejected)
            except UserError:
                body, parts, sources = "", [], []
            if explicit_batch_source:
                # A schema-free panel must not bypass the current-turn source requirement.
                if visual_turn.cards:
                    opening = visual_turn.batch_opening or body
                    return replace_missing_visual(
                        opening, visual_turn.merge(opening, []), sources, len(opening),
                        "部分图表未能生成。",
                    )
                return panel_fallback(body, [], sources, interactive=False) if parts or offered or rejected else output
            if visual_turn.used:
                for part in parts:
                    visual_turn.failures.pop(part["title"], None)
                parts = visual_turn.merge(body, parts)
            failed_diagrams = diagram_blocks(rejected, diagram_kinds)
            if (len(failed_diagrams) == 1 and len(rejected) == 1 and diagram_kinds
                    and not has_controls and not no_visual_requested(requested)
                    and not visual_turn.failures and not visual_turn.web_attempted):
                if on_preserve:
                    on_preserve(body, parts)
                at, candidate = failed_diagrams[0]
                combined_request = requested
                if panel_followup:
                    combined_request += "\n原问题：" + panel_followup["原问题"][:1000]
                cards, link = await repair_diagram(
                    output_ctx, runtime.resources, run, combined_request, body=body, candidate=candidate,
                    issues=issues, allowed=diagram_web_allowed, budget=visual_budget, token=cancellation_token,
                )
                if cards and len(cards) + len(parts) <= MAX_COMPONENTS:
                    placed = sorted([*parts, *({**card, "after":at} for card in cards)], key=lambda part: part["after"])
                    return wire_with_components(body, placed, sources)
                if link:
                    return replace_missing_visual(body, parts, sources, at, link)
                if parts:
                    return replace_missing_visual(body, parts, sources, at, "此处的图形未能生成。")
                return panel_fallback(body, [], sources, interactive=False)
            missing_visual = choose_missing_visual(
                rejected, after_retry=previous is not None or partial_retry is not None
            ) if flexible_visual else None
            if partial_retry is not None:
                old_body, old_parts, old_sources, (at, _) = partial_retry
                if len(parts) == 1 and not rejected and not parts[0]["state"]:
                    return replace_missing_visual(old_body, old_parts, old_sources, at, "", corrected=parts[0])
                body, parts, sources = old_body, old_parts, old_sources
                if missing_visual is None:
                    return replace_missing_visual(body, parts, sources, at, "此处的图形未能生成。")
                missing_visual = (at, missing_visual[1])
            if missing_visual is not None:
                if on_preserve:
                    on_preserve(body, parts)
                return await recover_visual(output_ctx, runtime.resources, run, requested, body=body, parts=parts,
                                            sources=sources, missing=missing_visual, allowed=allow_visual_web,
                                            budget=visual_budget, token=cancellation_token)
            if visual_turn.links and not rejected and not offered and not has_controls:
                return visual_turn.finalize(body, parts, sources)
            if not (native_panel or offered or rejected or issues or previous is not None):
                if visual_turn.used:
                    return visual_turn.finalize(body, parts, sources)

                return output
            # 只有本轮要求或已经提交的结构才是交付约束，说明文字不是。
            for part in offered:
                layout = part.get("layout")
                if isinstance(layout, dict):
                    expected_sliders = max(expected_sliders, sum(
                        kind == "slider" for kind, _ in visual_nodes(layout)
                    ))
                    if part.get("state"):
                        expected_metrics = max(expected_metrics, linked_metrics(layout))
            if validates_comparison:
                parts, inconsistent = discard_conflicting_tables(parts)
                if inconsistent:
                    issues.append("明细表同一分类、同一系列的数值与图不一致；按用户原始数据逐行核对")
            nodes = [node for part in parts for node in visual_nodes(part["layout"])]
            missing = missing_from(nodes) if parts else {"panel"}
            if validates_comparison and inconsistent:
                missing.add("requested_kind:table")
            bound_sliders = {node["bind"] for part in parts for node in walk_layout(part["layout"])
                             if node["type"] == "slider"}
            if len(bound_sliders) < expected_sliders:
                missing.add("slider")
            if sum(linked_metrics(part["layout"]) for part in parts if part["state"]) < expected_metrics:
                missing.add("metric")
            if not missing:
                if not rejected:
                    return visual_turn.finalize(body, parts, sources) if visual_turn.used or "<!-- yunyi-figures:" in body else output
                if len(rejected) == 1 and rejected[0][1].get("type") == "panel":
                    partial_retry = body, parts, sources, rejected[0]
                    if on_preserve:
                        on_preserve(body, parts)
                    raise ModelRetry("回答已有有效图块，只返回失败图块的替代对象；不要返回原正文、原图或重复任何工具调用。"
                                     + MATRIX_GUIDANCE + (WEB_GUIDANCE if allow_visual_web else "本轮不要生成网页。")
                                     + ("校验信息：" + "；".join(issues) if issues else ""))
                if parts and rejected:
                    at, _ = rejected[0]
                    return replace_missing_visual(body, parts, sources, at, "部分图形或控件未能生成。")
                return output
            if visual_turn.failures and not parts:
                return visual_turn.finalize(body, [], sources)
            if (body and set(targets) == {("diagram", "flow")}
                    and missing <= {"diagram", "requested_kind:flow", "panel"}
                    and not expected_sliders and not has_controls):
                # Leave the business output untouched. A separate typed command
                # will repair the missing diagram without replaying any tools.
                return output
            logging.getLogger("yunyi_core.panel_output").warning(
                "native_panel missing=%s text=%d", ",".join(sorted({key.split(":")[0] for key in missing})), len(body),
            )
            if previous is not None:
                best = max((previous, (body, parts, sources, rejected)), key=lambda candidate: (
                    bool(candidate[1]), -len(missing_from(
                        node for part in candidate[1] for node in visual_nodes(part["layout"])
                    )), bool(candidate[0]), len(candidate[0]),
                ))
                best_body, best_parts, best_sources, best_rejected = best
                if best_parts:
                    at = best_rejected[0][0] if best_rejected else max(part["after"] for part in best_parts)
                    note = (INTERACTIVE_PANEL_UNAVAILABLE if expected_sliders or has_controls
                            else "此处的图形或控件未能生成。")
                    return replace_missing_visual(best_body, best_parts, best_sources, at, note)
                return panel_fallback(best_body, best_parts, best_sources, interactive=bool(expected_sliders or has_controls))
            previous = body, parts, sources, rejected
            hint = PANEL_CONTROLS if has_controls or expected_sliders else ""
            hint += " 如无法生成，请保留可独立阅读的正文，不要声称有可操作的面板。"
            if expected_sliders:
                hint += f" 至少保留 {expected_sliders} 个分别绑定不同状态的滑杆。"
            if expected_metrics:
                hint += f" 保留至少 {expected_metrics} 个使用表达式的联动读数。幂运算写 a ^ b，函数只用白名单。"
            if issues:
                hint += " 上次的字段校验问题：" + "；".join(dict.fromkeys(issues)) + "。"
            if on_retry:
                on_retry()
            if not parts:
                if flexible_visual:
                    raise ModelRetry("没有可交付的图。先按需要选择可表达的组件，不要硬套失败的布局。"
                                     + MATRIX_GUIDANCE + (WEB_GUIDANCE if allow_visual_web else "本轮不要生成网页。") + hint)
                raise ModelRetry(PANEL_FOCUS.strip() + "上次没有有效 panel；按字段结构完整替换原回复。" + target_guidance + hint)
            raise ModelRetry("面板校验后缺少 " + "、".join(sorted(missing)) + "。请重写完整 JSON。" + target_guidance + hint)
    return agent
