import { submissionFiles, submissionTarget, submissionViewport } from "./submission";
import type { useWorkspaceLayout } from "../workspace/WorkspaceGrid";
import type { ChatSendResult, DiscoveryItem } from "../contracts/conversation";
import type { PanelFocus } from "../contracts/panel";
import { referencesSelectedPeriod } from "../panel/sharedPeriod";
import { foregroundQuestion, latestQuestion } from "../intentPresentation";
import { matchingResearch, researchDraft } from "../discoveryDraft";
import { opensChart } from "../contentNavigation";
import { useCallback } from "react";
import { mobileClient } from "../clientHost";
import { call, errorText } from "../client";
import { workspaceTaskKey } from "../workspaceTask";
import { panelCommand } from "../panel/command";
import { readViewState } from "../viewState";
import { referencesOpenTable } from "../workspaceIntent";
import { rememberExecutionLocation } from "../workspaceStartup";
import { useParallelSubmission } from "../conversation/useParallelSubmission";
import { handleFigureCommand } from "./figureCommand";
import type { MessageComposer } from "./useMessageComposer";
import type { WorkspaceState } from "../workspace/useWorkspaceState";
import type { WorkspaceNavigation } from "../workspace/useWorkspaceNavigation";
import type { ConversationReading } from "../conversation/useConversationReading";
import type { ContentNavigation } from "../workspace/useContentNavigation";
import { createWorkspaceCommands } from "../workspace/workspaceCommands";
import { useReplyPresentation } from "../conversation/useReplyPresentation";

export function useMessageSubmission(
  workspace: WorkspaceState, navigation: WorkspaceNavigation, draft: MessageComposer, replies: ConversationReading,
  content: ContentNavigation, layout: ReturnType<typeof useWorkspaceLayout>,
) {
  const {
    session: { data, online, activeAction, refresh, pageEnd, keepHistory, setAnchor },
    analysis: { rootWorkspace, taskWorkbench, taskStructured }, contentHost, thread, mainContent, followTail,
    utility, decisionPending, focusedPreview, transcript, workspaceTaskRevision, setStandby, setStartupAttention, setTranscript,
  } = workspace;
  const { exitAnalysisView, leaveUtilityForResult, leaveDiscoveriesForDraft } = navigation;
  const {
    editor, latestSubmission, setNotice, setInFlight, sendingQuestion, inFlight, presentationWait, setPresentationWait,
    focus, setFocus, panelFocus, setPanelFocus, clearPanelFocus, preparePanelAction, panelFocusRevision,
    composer: { input, setInput, discoveryDraft, inputTooLarge },
    attachments: { drafts, missingDrafts, setDrafts, filesReading, fileReadInProgress, composerRevision },
  } = draft;
  const {
    activeTable, selection: { reading }, suppressedReplies, submittedIntent, setSubmittedIntent,
    setRetainUntilResult, setWorkspaceFollow, setTableFollow, setRelatedReading,
  } = replies;
  const { setContentChoices, placeContent } = content;
  const { invalidatePresentation, isPresentationCurrent } = contentHost;
  const { scene: { joined }, sceneGrid } = layout;
  const { handleWorkspaceCommand, handleNavigationCommand, offlineBlocked } =
    createWorkspaceCommands(workspace, navigation, draft, replies, content, layout);
  const presentReply = useReplyPresentation(workspace, navigation, replies, placeContent, setNotice);
  const parallel = useParallelSubmission(online, setNotice, setInFlight);
  const { submitParallel } = parallel;

  const stopReply = useCallback(async (question: number) => {
    // A stopped turn no longer has permission to replace the current scene.
    if (suppressedReplies.current.size >= 96) {
      const oldest = suppressedReplies.current.values().next().value;
      if (oldest !== undefined) suppressedReplies.current.delete(oldest);
    }
    suppressedReplies.current.add(question);
    try {
      const result = await call<{requested:boolean}>("chat.stop", { question });
      await refresh();
      return result.requested;
    } catch (e) {
      suppressedReplies.current.delete(question);
      setNotice(errorText(e));
      return false;
    }
  }, [refresh, setNotice]);

  preparePanelAction.current = (next: PanelFocus) => {
    if (input.trim() || drafts.length || focus || decisionPending || !online || activeAction.current) {
      setNotice("请先完成当前输入或待确认事项，再提交面板参数。");
      return false;
    }
    composerRevision.current++;
    panelFocusRevision.current++;
    setPanelFocus(next);
    setInput("请根据当前面板选定的条件和参数继续分析。");
    setNotice("面板参数已准备好，确认后发送。");
    editor.current?.focus();
    return true;
  };

  function submit(skipChartStyle = false) {
    if (inputTooLarge || missingDrafts.length || filesReading || fileReadInProgress.current) return;
    setContentChoices(null);
    const research = !focus && !panelFocus && !decisionPending && utility?.kind !== "execution" && !rootWorkspace
      && !drafts.some(draft => draft.kind === "analysis") ? matchingResearch(discoveryDraft.current, input) : null;
    const viewedTable = !research && !drafts.length && !decisionPending && online ? activeTable : undefined;
    // An explicitly selected research draft is a conversation request. Its source URL
    // and wording must not be intercepted as a local "open source" or layout command.
    if (!research && !drafts.length) {
      if (!skipChartStyle && !decisionPending && online && !rootWorkspace && !utility && !sendingQuestion
          && handleFigureCommand({
            input, reading, messages: data.messages, contentHost, panelFocus, composerRevision,
            setInput, setNotice, setInFlight, setPresentationWait, placeContent, fallback: () => submit(true),
          })) return;
      if (handleWorkspaceCommand(viewedTable) || handleNavigationCommand()) return;
    }
    sendQuestion(research, viewedTable);
  }

  function beginParallelSubmission() {
    followTail.current = true;
    pageEnd.current = null;
    keepHistory.current = false;
    setAnchor(null);
    invalidatePresentation();
    latestSubmission.current++;
    workspaceTaskRevision.current++;
    setTranscript(false);
    setSubmittedIntent(undefined);
    setInput("");
    setNotice("");
  }

  function sendQuestion(research: ReturnType<typeof matchingResearch>, viewedTable: ConversationReading["activeTable"]) {
    if (!online || activeAction.current || (!input.trim() && !drafts.length)) return;
    setStandby(false);
    setStartupAttention(undefined);
    const text = input.trim() || "请看这张图片。";
    const explicitChat = !drafts.length && /^(?:先)?(?:闲聊一下|聊聊|换个话题)[：:\s、，]*/.test(text);
    const activeExecution = utility?.kind === "execution" && !explicitChat && !drafts.some(draft => draft.kind === "analysis")
      ? utility.question : undefined;
    if (!activeExecution) rememberExecutionLocation();
    if (utility && !activeExecution) leaveUtilityForResult();
    if (!research && submitParallel(text, Boolean(drafts.length || focus || panelFocus), beginParallelSubmission, refresh, activeExecution)) return;
    if (drafts.some(draft => draft.kind === "analysis") && !input.trim()) {
      setNotice("请说明这些材料要用于什么分析。");
      return;
    }
    followTail.current = true;
    if (pageEnd.current !== null) keepHistory.current = false;
    pageEnd.current = null;
    setAnchor(null);
    if (explicitChat && !decisionPending) {
      if (focusedPreview) contentHost.closeVisible?.();
      if (rootWorkspace) exitAnalysisView();
    }
    const sending = drafts;
    const replyFocus = panelFocus?.period && !referencesSelectedPeriod(text) ? null : panelFocus;
    const change = !research && !sending.length && !focus && !decisionPending ? panelCommand(text, data.messages, replyFocus) : null;
    if (change?.error) {
      setNotice(change.error);
      return;
    }
    const keepJoinedContent = joined && !explicitChat;
    const leavePreviewOnResult = focusedPreview && !keepJoinedContent && !decisionPending && !explicitChat
      && !panelFocus && !(sending.length === 0 && opensChart(text));
    const tableContext = viewedTable && !explicitChat && referencesOpenTable(text) ? viewedTable : undefined;
    const after = latestQuestion(data.messages)?.id ?? 0;
    const tableSubmission = tableContext && { key: tableContext.key, text, after };
    if (tableSubmission) setTableFollow(tableSubmission);
    const ticket = invalidatePresentation();
    const submission = ++latestSubmission.current;
    setRetainUntilResult(leavePreviewOnResult && !tableContext ? {ticket,submission} : undefined);
    const composerAtSubmit = composerRevision.current;
    const taskRevision = workspaceTaskRevision.current;
    const canPresent = () => latestSubmission.current === submission && workspaceTaskRevision.current === taskRevision
      && isPresentationCurrent(ticket) && !explicitChat;
    const { selectedTask, selectedStructured, structuredSubmission, followWorkspace } = submissionTarget({
      text, fileKind: sending[0]?.kind, workbench: taskWorkbench?.id, structured: taskStructured,
      structuredVisible: rootWorkspace?.kind === "structured",
      workspaceVisible: (!focusedPreview || keepJoinedContent) && !activeExecution && !transcript && !explicitChat,
      explicitReference: Boolean(change || focus || panelFocus),
    });
    if (followWorkspace && rootWorkspace) {
      setWorkspaceFollow({
        key: workspaceTaskKey({kind: rootWorkspace.kind, id: rootWorkspace.snapshot.id}),
        after,
      });
    }
    if (transcript) {
      setTranscript(false);
      if (rootWorkspace) exitAnalysisView();
    }
    const submitted = {
      text,
      after,
      previous: foregroundQuestion(data.messages, submittedIntent)?.id,
    };
    setSubmittedIntent(submitted);
    const continuation = /^(?:继续(?:讲|说|解释|展开)|(?:再)?举(?:个|一[个些])例子|能(?:再)?详细(?:讲|说)不?)/.test(text);
    const previousReading = continuation
      ? [...data.messages].reverse().find(message => message.role === "云仪")?.id : undefined;
    setRelatedReading(replyFocus?.message ?? previousReading);
    setInput("");
    setDrafts([]);
    setFocus(null);
    clearPanelFocus();
    setInFlight(count => count + 1);
    setNotice("");
    editor.current?.focus();
    const tableView = tableContext ? readViewState(tableContext.resource) : undefined;
    const viewport = submissionViewport([mainContent.current, sceneGrid.current], thread.current, mobileClient());
    const request = {
      text,
      viewport,
      reference: focus,
      ...(research ? {discovery_id: research.id} : {}),
      ...(tableContext ? {table_context: {id: tableContext.resource.id, version: tableContext.resource.version,
        sheet: tableView?.sheet ?? 0, months: tableView?.months ?? 0}} : {}),
      ...(activeExecution ? { work_scene_id: activeExecution } : {}),
      ...(selectedTask ? { workbench_id: selectedTask,
        ...(rootWorkspace?.kind === "analysis" ? { workbench_version: rootWorkspace.snapshot.version } : {}),
      } : {}),
      ...(selectedStructured ? { structured_id: selectedStructured, structured_version: taskStructured?.version } : {}),
      ...(change?.target ? { panel_change: change.target } : replyFocus ? { focus: replyFocus } : {}),
      ...submissionFiles(sending, structuredSubmission),
    };

    void call<ChatSendResult>("chat.send", request).catch(error => {
      // 早发的失败不能把新问题已经清空的编辑器恢复成旧草稿。
      if (latestSubmission.current === submission && composerRevision.current === composerAtSubmit) {
        discoveryDraft.current = research;
        setInput(draft => draft || input);
        setDrafts(current => current.length ? current : sending);
      }
      throw error;
    }).then(async result => {
      if (suppressedReplies.current.has(result.id)) return;
      if (Number.isInteger(result.id)) {
        setSubmittedIntent(current => current === submitted ? { ...submitted, question: result.id } : current);
        if (tableSubmission) setTableFollow(current => current === tableSubmission ? { ...tableSubmission, question: result.id } : current);
      }
      if (change?.target) {
        const update = result.panel_change;
        const applied = update && update.revision === change.target.revision &&
          Number.isFinite(update.value) && change.apply(update.value);
        setNotice(applied ? `已把「${update.label}」调整为 ${update.display}。` : "面板已有新操作，保留了较新的值。");
        await refresh();
        return;
      }
      await presentReply(result, { ticket, selectedStructured, selectedTask, canPresent });
    }).catch(error => setNotice(errorText(error)))
      .finally(() => setInFlight(count => count - 1));
  }

  function chooseSuggestion(item: DiscoveryItem) {
    if (input || drafts.length || missingDrafts.length || filesReading || focus || panelFocus || !online || activeAction.current || decisionPending) return;
    composerRevision.current++;
    discoveryDraft.current = researchDraft(item);
    setInput(item.draft);
    leaveDiscoveriesForDraft();
  }

  const local = presentationWait && !presentationWait.cancelled && isPresentationCurrent(presentationWait.ticket)
    ? {
        label: presentationWait.label,
        cancel: () => {
          invalidatePresentation();
          setPresentationWait(current => current ? { ...current, cancelled: true } : current);
          editor.current?.focus({ preventScroll: true });
        },
      }
    : undefined;

  return {
    submit, stopReply, chooseSuggestion, parallel, offlineBlocked, local,
    sending: presentationWait ? inFlight > 1 : sendingQuestion,
  };
}
