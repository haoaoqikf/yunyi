import type { useWorkspaceLayout } from "./WorkspaceGrid";
import type { ContentTarget, ResourceReference } from "../contracts/resource";
import type { ChatMessage } from "../contracts/conversation";
import { foregroundQuestion } from "../intentPresentation";
import { presentableReply } from "../CommandStatus";
import { contentCommand, contextualSources, contextualTarget, externalContentCommand, layoutCommand, needsLayoutPlanner } from "../contentNavigation";
import { errorText, openExternal } from "../client";
import { resourceKey } from "../resource";
import { tableIntent, tableMonthIntent, workspaceIntent } from "../workspaceIntent";
import { readExecutionLocation } from "../workspaceStartup";
import { historicalIntent } from "../WorkspaceHistory";
import { executionIntent } from "../WorkspaceExecution";
import { taskBoardIntent } from "../WorkspaceTasks";
import { backgroundBoardIntent } from "../WorkspaceBackground";
import { resolvePeriodCommand } from "../composer/figureCommand";
import type { MessageComposer } from "../composer/useMessageComposer";
import type { WorkspaceState } from "./useWorkspaceState";
import type { WorkspaceNavigation } from "./useWorkspaceNavigation";
import type { ConversationReading } from "../conversation/useConversationReading";
import type { ContentNavigation } from "./useContentNavigation";

function resolveOpenTarget(
  open: NonNullable<ReturnType<typeof contentCommand>>, current: ContentTarget | undefined,
  { analysis: { rootWorkspace }, session: { data, anchor } }: WorkspaceState, reading: readonly ChatMessage[],
) {
  const focusedResult = rootWorkspace?.snapshot.id;
  const sourceMessage = focusedResult !== undefined && data.messages.some(message => message.id === focusedResult && message.role === "云仪")
    ? focusedResult : anchor ?? ([...reading].reverse().find(message => message.role === "云仪" && message.status === "完成")?.id);
  // A structured workbench's original is its evidence, never its exported
  // internal snapshot. Prefer evidence from the current version.
  const structuredSource = !open.url && open.kind === "source" && open.recent
    && rootWorkspace?.kind === "structured" ? rootWorkspace.snapshot : undefined;
  if (!structuredSource) {
    const explicit = contextualTarget(open, data.messages, current, sourceMessage);
    const options = !explicit && open.kind === "source" && open.recent
      ? contextualSources(data.messages, sourceMessage) : undefined;
    return { explicit, options, structuredSource };
  }
  const sources = new Map<string, ResourceReference>();
  for (const item of [...(structuredSource.evidence ?? []), ...structuredSource.rows.flatMap(row => row.evidence)]) {
    const ref = item.resource;
    if (ref && ["web", "pdf", "document", "code"].includes(ref.kind)) sources.set(resourceKey(ref), ref);
  }
  // Empty-result CSV workbenches still have their registered original attachment.
  if (!sources.size && structuredSource.domain === "csv")
    for (const ref of data.messages.find(message => message.id === structuredSource.id)?.resources ?? [])
      if (/\.(?:csv|xlsx)$/i.test(ref.name)) sources.set(resourceKey(ref), ref);
  const options = Array.from(sources.values(), resource => ({
    target: { kind: "resource" as const, resource }, label: resource.name, source: structuredSource.id,
  }));
  const single = options.length === 1 ? options[0].target.resource : undefined;
  const explicit = single ? { kind: "resource" as const, id: single.id, version: single.version } : undefined;
  return { explicit, options: explicit ? undefined : options, structuredSource };
}

export function createWorkspaceCommands(
  workspace: WorkspaceState, navigation: WorkspaceNavigation, draft: MessageComposer,
  replies: ConversationReading, content: ContentNavigation, layout: ReturnType<typeof useWorkspaceLayout>,
) {
  const {
    contentHost, utility, focusedPreview, transcript, pausedScene, showUtilityResource, decisionPending,
    setStandby, setStartupAttention, setTranscript, setPausedScene, invalidateNavigation,
    session: { data, online, anchor }, analysis: { rootWorkspace, selectedWorkspace, workspaceTask, setTaskSourceVisible },
  } = workspace;
  const {
    openSettings, showDiscoveries, closeUtility, showTranscript, resumeScene, exitAnalysisView,
    leaveUtilityForResult, revealAnalysis, openExecution, openUtility, openBackground, openHistory,
  } = navigation;
  const {
    attachments: { composerRevision, drafts }, composer: { input, setInput }, editor, setNotice,
    periodViews, setReplyPeriod, setPanelFocus,
  } = draft;
  const { selection: { reading }, submittedIntent, setRelatedReading, setSubmittedIntent, setTableFollow } = replies;
  const { dismissContent, changeContentLayout, setContentChoices, openContentRequest, openTable, filterTable, planLayout } = content;
  const { scene: { joined }, setVisiblePane } = layout;
  const { invalidatePresentation } = contentHost;

  function handleWorkspaceIntent(intent: NonNullable<ReturnType<typeof workspaceIntent>>) {
    composerRevision.current++;
    setInput("");
    setNotice("");
    if (intent.kind === "settings") {
      openSettings();
      return;
    }
    if (intent.kind === "discoveries") {
      showDiscoveries();
      return;
    }
    if (intent.kind === "back") {
      if (utility) {
        if (showUtilityResource) dismissContent();
        closeUtility();
      } else if (transcript) showTranscript(false);
      else if (focusedPreview) {
        invalidateNavigation();
        dismissContent();
      } else if (pausedScene) resumeScene();
      else if (rootWorkspace) exitAnalysisView();
      else {
        const current = foregroundQuestion(data.messages, submittedIntent);
        const earlier = current && [...data.messages].reverse().find(message => message.role === "用户"
          && message.id < current.id && !message.detail.navigation
          && data.messages.some(reply => reply.reply_to === message.id && presentableReply(reply)));
        if (earlier) {
          invalidateNavigation();
          setRelatedReading(undefined);
          setSubmittedIntent({text:earlier.body,after:earlier.id-1,previous:earlier.id});
          setStandby(false);
        } else setNotice("没有更早的内容可返回。");
      }
      return;
    }
    if (intent.kind === "conversation") {
      setStandby(false);
      setStartupAttention(undefined);
      if (focusedPreview && !utility) {
        invalidateNavigation();
        contentHost.pausePreview();
        setTranscript(false);
        setPausedScene("preview");
        requestAnimationFrame(() => editor.current?.focus({preventScroll:true}));
      } else if (focusedPreview) contentHost.closeVisible?.();
      else if (utility) closeUtility();
      else if (transcript) showTranscript(false);
      else if (rootWorkspace) exitAnalysisView();
      else editor.current?.focus({ preventScroll: true });
      return;
    }
    if (intent.kind === "work") {
      setTranscript(false);
      if (utility) leaveUtilityForResult();
      if (pausedScene === "work" && selectedWorkspace) resumeScene();
      else if (workspaceTask && !rootWorkspace) {
        revealAnalysis(workspaceTask.kind, workspaceTask.id);
      } else if (!rootWorkspace) setNotice("没有找到可继续的分析。你也可以说「打开历史」查找之前的工作。");
      return;
    }
    const active = contentHost.session?.view;
    if (active?.kind === "resource") {
      if (utility) closeUtility();
      return;
    }
    const paused = contentHost.parked?.view;
    if (paused?.kind === "resource") {
      if (utility) leaveUtilityForResult();
      contentHost.resumePreview();
      if (pausedScene === "preview") setPausedScene(null);
      return;
    }
    // Only use references already returned by the core. Never guess an arbitrary local path.
    const selected = rootWorkspace ? data.messages.find(message => message.id === rootWorkspace.snapshot.id)
      : anchor !== null ? data.messages.find(message => message.id === anchor)
      : data.messages.slice().reverse().find(message => message.role === "云仪");
    const refs = new Map<string, ResourceReference>();
    for (const ref of selected?.resources ?? []) {
      if (["pdf", "document", "code", "web"].includes(ref.kind)) refs.set(`${ref.id}/${ref.version}`, ref);
    }
    if (refs.size === 1) {
      if (utility) leaveUtilityForResult();
      contentHost.openResource(refs.values().next().value!);
    } else if (!refs.size && rootWorkspace?.kind === "structured") {
      if (utility) leaveUtilityForResult();
      setTaskSourceVisible(true);
    } else {
      setNotice(refs.size ? "这条回答关联了多份原文，请点选文件，或在历史里按文件名查找。"
        : "当前没有可直接打开的原文。可以在历史里按文件名查找。");
    }
  }

  function handleWorkspaceCommand(viewedTable: ConversationReading["activeTable"]): boolean {
    if (!decisionPending && executionIntent(input)) {
      const last = foregroundQuestion(data.messages, submittedIntent)?.id;
      const recent = readExecutionLocation()?.question;
      const question = utility?.kind === "execution" ? utility.question : recent ?? last;
      if (!question) { setNotice("还没有可打开的工作现场。先交办一件事。"); return true; }
      composerRevision.current++;
      setInput("");
      openExecution(question);
      return true;
    }
    if (!decisionPending && (backgroundBoardIntent(input) || taskBoardIntent(input))) {
      const background = backgroundBoardIntent(input);
      composerRevision.current++;
      setInput("");
      if (background) openBackground();
      else openUtility({ kind: "tasks" });
      return true;
    }
    if (!decisionPending && !utility && !transcript && !rootWorkspace
        && (!focusedPreview || joined)) {
      const range = resolvePeriodCommand(input, reading, periodViews);
      if (range) {
        composerRevision.current++;
        if (range.focus) setPanelFocus(range.focus);
        setReplyPeriod(range.id, range.view);
        setInput("");
        setNotice("");
        return true;
      }
    }
    const months = viewedTable ? tableMonthIntent(input) : undefined;
    if (viewedTable && months !== undefined) {
      filterTable(viewedTable, months, () => setTableFollow(undefined));
      return true;
    }
    const table = !decisionPending && online ? tableIntent(input) : null;
    if (table) { openTable(table); return true; }
    return false;
  }

  function openRequestedContent(open: NonNullable<ReturnType<typeof contentCommand>>) {
    if (!online) { setNotice("连接本地核心后才能打开内容。"); return true; }
    const view = contentHost.session?.view;
    const current = view?.kind === "resource" ? {kind:"resource" as const,resource:view.resource}
      : view?.kind === "web" ? {kind:"web" as const,url:view.url} : undefined;
    if (!open.url && open.recent && current?.kind === "web" && open.kind === "web") {
      setInput("");
      if (open.placement === "compare" || open.placement === "stack") changeContentLayout(open.placement);
      return true;
    }
    const { explicit, options, structuredSource } = resolveOpenTarget(open, current, workspace, reading);
    if (options) {
      if (options.length > 1) {
        invalidatePresentation();
        setInput("");
        setNotice("当前内容关联了多份原文，请选一份打开。");
        setContentChoices({text:open.text,kind:open.kind,placement:open.placement,items:options.slice(0,8)});
        return true;
      }
      if (current?.kind === "web") {
        setInput("");
        setNotice("");
        setVisiblePane("preview");
        changeContentLayout(open.placement === "compare" || open.placement === "stack" ? open.placement : "temporary");
        return true;
      }
      if (structuredSource) {
        setInput("");
        setNotice("当前报告没有可打开的原始文件。可以提供原文链接或打开已有文件。");
        return true;
      }
    }
    openContentRequest(input.trim(),open.kind,open.placement,explicit,!open.recent);
    return true;
  }

  function handleNavigationCommand(): boolean {
    const intent = !decisionPending ? workspaceIntent(input) : null;
    const external = externalContentCommand(input);
    if (external) {
      const url = external.url;
      if (decisionPending || !online || external.ambiguous || !url) {
        setNotice("请给出要外开的网页链接，或点网页预览里的「在浏览器中打开」。");
        return true;
      }
      const text = input;
      const revision = ++composerRevision.current;
      setInput("");
      setNotice("");
      void openExternal(url).catch(error => {
        if (composerRevision.current === revision) setInput(draft => draft || text);
        setNotice(errorText(error));
      });
      return true;
    }
    const open = contentCommand(input);
    if (open && decisionPending) { setNotice("请先处理当前待确认事项。"); return true; }
    if (open && intent?.kind !== "source") return openRequestedContent(open);
    const edit = !decisionPending && focusedPreview ? layoutCommand(input) : undefined;
    if (edit) { setInput(""); setNotice(""); changeContentLayout(edit); return true; }
    if (focusedPreview && !decisionPending && needsLayoutPlanner(input)) {
      if (!online) { setNotice("连接本地核心后才能判断布局。"); return true; }
      planLayout();
      return true;
    }

    if (intent?.kind === "transcript") {
      composerRevision.current++;
      setInput("");
      if (!transcript) showTranscript();
      return true;
    }
    if (intent) { handleWorkspaceIntent(intent); return true; }
    const historicalQuery = historicalIntent(input);
    if (historicalQuery && !decisionPending) {
      composerRevision.current++;
      setInput("");
      openHistory(historicalQuery.query, historicalQuery.direct, historicalQuery.presentation);
      return true;
    }
    return false;
  }

  const offlineBlocked = !online && (drafts.length > 0 || workspace.session.modals.length > 0 ||
    !(backgroundBoardIntent(input) || taskBoardIntent(input) || executionIntent(input)
      || (!decisionPending && (historicalIntent(input) || workspaceIntent(input)))));
  return { offlineBlocked, handleWorkspaceCommand, handleNavigationCommand };
}
