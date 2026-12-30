import { submissionTarget, submissionViewport } from "./composer/submission";
import { useWorkspaceLayout, WorkspaceGrid } from "./workspace/WorkspaceGrid";
import type { ContentTarget, ResourceReference } from "./contracts/resource";
import type { ChatSendResult, DiscoveryItem, TimelineData, ChatMessage } from "./contracts/conversation";
import type { PanelFocus, Panel } from "./contracts/panel";
import { referencesSelectedPeriod, type PeriodView } from "./panel/sharedPeriod";
import { decidePresentation, foregroundQuestion, latestQuestion, newerSharedQuestion, sameWorkspaceScope, type SubmittedIntent } from "./intentPresentation";
import { CommandStatus, presentableReply } from "./CommandStatus";
import { Discovery, DiscoveryDetail, DiscoveryEmpty } from "./Discovery";
import { matchingResearch, researchDraft } from "./discoveryDraft";
import { DiscoveryNotice } from "./DiscoveryNotice";
import { useDiscoveryNotice } from "./useDiscoveryNotice";
import { WorkspaceReveal } from "./design-system/SurfaceMotion";
import { useThreadResize } from "./threadResize";
import { useFloatingEntry } from "./floatingEntry";
import { WebLinkContext } from "./webLink";
import { contentCommand, contextualSources, contextualTarget, externalContentCommand, isLayoutEdit, layoutCommand, needsLayoutPlanner, opensChart, type LayoutEdit, type Placement, type TargetRequest } from "./contentNavigation";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { browserClient, logoutBrowser, mobileClient } from "./clientHost";
import { isTauri } from "@tauri-apps/api/core";
import { call, errorText, openExternal } from "./client";
import { readAnalysisView, saveAnalysisView, workspaceTaskKey } from "./workspaceTask";
import { CopyContextMenu } from "./ClipboardActions";
import { MobileSetup } from "./MobileSetup";
import { ModalHost } from "./ModalHost";
import { panelCommand } from "./panel/command";
import { PanelFocusContext } from "./panel/focus";
import { requiresDecision } from "./surfaceState";
import { syncNativeTitlebar } from "./appearance";
import { BrandMark } from "./design-system/icons/BrandMark";
import { MessageContent } from "./StreamingReply";
import { ActiveResourcePreview } from "./Resources";
import { resourceKey } from "./resource";
import { PanelExpandContext } from "./panel/expand";
import { WorkspaceObjective, WorkspaceRoot } from "./WorkspaceRoot";
import { readViewState } from "./viewState";
import { referencesOpenTable, tableIntent, tableMonthIntent, workspaceIntent } from "./workspaceIntent";
import { forgetExecutionLocation, initialWorkspace, readExecutionLocation, readPrimaryDocument, rememberExecutionLocation, rememberPrimaryDocument } from "./workspaceStartup";
import { historicalIntent, WorkspaceHistory, type HistoryPresentation } from "./WorkspaceHistory";
import { executionIntent, WorkspaceExecution, type WorkScene } from "./WorkspaceExecution";
import { taskBoardIntent, WorkspaceTasks } from "./WorkspaceTasks";
import { backgroundBoardIntent, WorkspaceBackground } from "./WorkspaceBackground";
import { WorkspaceSurfaces } from "./WorkspaceSurfaces";
import { WorkspaceLayout, WorkspaceProgressSummary } from "./workspace/WorkspaceLayout";
import { readAnchor, restoreReadingAnchor, useWorkspaceSurfaces, type ReadingAnchor } from "./workspace/useWorkspaceSurfaces";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { useAttachments } from "./composer/useAttachments";
import { useComposerDraft } from "./composer/useComposerDraft";
import { useParallelSubmission } from "./conversation/useParallelSubmission";
import { useConversationSession } from "./conversation/useConversationSession";
import { ComposerForm } from "./composer/ComposerForm";
import { ParallelNotice } from "./conversation/ParallelNotice";
import { useAnalysisWorkspace } from "./workspace/useAnalysisWorkspace";
import { MessageList } from "./conversation/MessageList";
import { useReadingPosition } from "./conversation/useReadingPosition";
import { useSettings } from "./settings/useSettings";
import { type PresentationWait, handleFigureCommand, resolvePeriodCommand } from "./composer/figureCommand";
import { PendingDecisions } from "./conversation/PendingDecisions";
import { useReplySelection } from "./conversation/useReplySelection";

const Preferences = lazy(() => import("./Preferences"));

const ignoreGrowth = () => {};

export default function App() {
  const latestSubmission = useRef(0);
  const [inFlight, setInFlight] = useState(0);
  const [presentationWait, setPresentationWait] = useState<PresentationWait>();
  const [retainUntilResult, setRetainUntilResult] = useState<{ticket:number; submission:number}>();
  const suppressedReplies = useRef(new Set<number>());
  const sendingQuestion = inFlight > 0;
  const [panel, setPanel] = useState("对话");
  const [settingsOpened, setSettingsOpened] = useState(false);
  const titlebarPalette = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (titlebarPalette.current) return syncNativeTitlebar(titlebarPalette.current);
  }, []);
  const [focus, setFocus] = useState<string | null>(null);
  const [panelFocus, setPanelFocus] = useState<PanelFocus | null>(null);
  const panelFocusRevision = useRef(0);
  const preparePanelAction = useRef<(next: PanelFocus) => boolean>(()=>false);
  const panelFocusPublisher = useMemo(() => ({
    publish: setPanelFocus,
    revision: () => panelFocusRevision.current,
    prepare: (next: PanelFocus) => preparePanelAction.current(next),
  }), []);
  function clearPanelFocus() {
    panelFocusRevision.current++;
    setPanelFocus(null);
  }
  const composer = useComposerDraft();
  const { input, setInput, discoveryDraft, inputTooLarge } = composer;
  const [notice, setNotice] = useState("");
  const attachments = useAttachments(setNotice);
  const { drafts, missingDrafts, setDrafts, filesReading, fileReadInProgress, composerRevision } = attachments;
  const [startupResolved, setStartupResolved] = useState(false);
  const [standby, setStandby] = useState(false);
  const [startupAttention, setStartupAttention] = useState<string>();
  const [initialDocument] = useState(readPrimaryDocument);
  const [initialExecution] = useState(readExecutionLocation);
  const startupExecutionProbe = useRef(false);
  const [restoredExecution, setRestoredExecution] = useState<WorkScene>();
  const thread = useRef<HTMLElement>(null);
  const mainContent = useRef<HTMLDivElement>(null);
  const layoutRoot = useRef<HTMLDivElement>(null);
  const settingsEntry = useRef<HTMLButtonElement>(null);
  const [transcript, setTranscript] = useState(false);
  const transcriptFromPreview = useRef(false);
  const [relatedReading, setRelatedReading] = useState<number>();
  const [submittedIntent, setSubmittedIntent] = useState<SubmittedIntent>();
  const [periodViews, setPeriodViews] = useState<ReadonlyMap<number, PeriodView>>(new Map());
  function setReplyPeriod(id: number, view: PeriodView) {
    setPeriodViews(previous => new Map(previous).set(id, view));
  }
  const [tableMonths, setTableMonths] = useState<ReadonlyMap<string, number>>(new Map());
  const [tableFollow, setTableFollow] = useState<{key: string; text: string; after: number; question?: number}>();
  const [workspaceFollow, setWorkspaceFollow] = useState<{key: string; after: number}>();
  const [utility, setUtility] = useState<{ kind: "history"; query: string; direct: boolean; presentation?: HistoryPresentation; visit: number }
    | { kind: "tasks" } | { kind:"execution"; question:number } | { kind:"discoveries" } | { kind: "discovery"; item: string } | { kind: "background"; task?: string; visit: number } | null>(null);
  const discoveryEntry = useRef<HTMLButtonElement>(null);
  const discoveryReturn = useRef<string | undefined>(undefined);
  const beforeDiscoveries = useRef<typeof utility>(null);
  const discoveryPausedPreview = useRef(false);
  const utilityPosition = useRef<{ anchor: ReadingAnchor | null; top: number; trigger?: HTMLElement; returnToDiscoveryEntry?: boolean } | null>(null);
  const utilityVisit = useRef(0);
  const restoreScroll = useRef<ReadingAnchor | null>(null);
  const followTail = useRef(true);
  const conversationEntry = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [analysisView, setAnalysisViewState] = useState(readAnalysisView);
  const setAnalysisView = useCallback((visible: boolean) => {
    saveAnalysisView(visible);
    setAnalysisViewState(visible);
  }, []);
  const contentHost = useWorkspaceSurfaces({
    root: layoutRoot, thread, editor, restoreScroll, chatVisible: panel === "对话",
  });
  const [showUtilityResource, setShowUtilityResource] = useState(false);
  const [contentChoices,setContentChoices] = useState<{text:string;kind:string;placement:Placement;
    items:{target:ContentTarget;label:string;source:number}[]} | null>(null);
  const switchOrigin = useRef<{analysis:boolean; preview:boolean; utility:typeof utility} | undefined>(undefined);
  const focusedPreview = Boolean(contentHost.session && (!utility || showUtilityResource));
  const { invalidatePresentation, isPresentationCurrent, presentPanel, openWeb } = contentHost;
  const openReminder = useCallback((item: string | null) => {
    utilityPosition.current = null;
    setUtility(null);
    setAnalysisView(false);
    setStandby(false);
    restoreScroll.current = null;
    setPanel("对话");
    setTranscript(true);
    setFocus(item);
  }, [setAnalysisView]);
  const session = useConversationSession({
    thread, editor, followTail, restoreScroll, latestSubmission, invalidatePresentation, setNotice, setStandby, openReminder,
  });
  const {
    data, stream, loaded, connection, online, connect, refresh, run, retry, pendingRetries,
    page, pageEnd, keepHistory, anchor, setAnchor,
    modals, busy, activeAction, pendingSurfaceAction, surfaceError, act, openModal, closeModal,
  } = session;
  const parallel = useParallelSubmission(online, setNotice, setInFlight);
  const { submitParallel } = parallel;
  const decisionPending = modals.length > 0 || (data.surfaces ?? []).some(requiresDecision);
  const startupCanPresent = useRef(false);
  useLayoutEffect(() => { startupCanPresent.current = online && !decisionPending && panel === "对话" && !utility; }, [online, decisionPending, panel, utility]);
  const hasUtility = Boolean(utility);
  const openWebLink = useCallback((url: string) => {
    // User-opened links from a utility have the same child-preview behavior
    // as its file and evidence buttons, so returning keeps that surface.
    if (hasUtility) setShowUtilityResource(true);
    openWeb(url);
  }, [hasUtility, openWeb]);
  const workspaceTaskRevision = useRef(0);
  const [pausedScene, setPausedScene] = useState<"work" | "preview" | null>(null);
  const {
    workspaceTask, focusWorkspaceTask, taskStructured, taskWorkbench, selectedWorkspace, rootWorkspace,
    missingWorkspace, rawVisible, evidenceRow, arrangements, arrangeResults, setTaskSourceVisible,
    inspectRaw, inspectEvidence, openEvidenceResource, structuredAction, updateWorkbench, workspaceProgress,
  } = useAnalysisWorkspace({
    data, loaded, online, analysisView, workspaceTaskRevision, invalidateNavigation, setNotice, refresh,
    openResource: contentHost.openResource,
  });
  const visibleWorkspace = useRef<ChatSendResult["workspace_scope"]>(undefined);
  useLayoutEffect(() => {
    visibleWorkspace.current = rootWorkspace && !utility && !focusedPreview && !transcript && !decisionPending
      && panel === "对话" ? {kind:rootWorkspace.kind, id:rootWorkspace.snapshot.id, version:rootWorkspace.snapshot.version}
      : undefined;
  }, [rootWorkspace, utility, focusedPreview, transcript, decisionPending, panel]);

  useEffect(() => {
    if (startupResolved || !loaded || !online) return;
    const canResumeWork = analysisView && Boolean(selectedWorkspace);
    const missing = missingWorkspace?.id === workspaceTask?.id && missingWorkspace?.kind === workspaceTask?.kind;
    if (analysisView && workspaceTask && !canResumeWork && !missing) return;
    if (analysisView && !canResumeWork) setAnalysisView(false);
    const initial = initialWorkspace(data, initialDocument, Boolean(input));
    if (startupExecutionProbe.current) return;
    setStartupResolved(true);
    setStartupAttention(initial.pending?.id);
    if (!canResumeWork && !initial.pending && !decisionPending && initialExecution?.resume
        && !contentHost.session && !utility && panel === "对话" && workspaceTaskRevision.current === 0) {
      startupExecutionProbe.current = true;
      const ticket = invalidatePresentation();
      const requestRevision = stream.revision;
      const isCurrent = () => workspaceTaskRevision.current === 0 && isPresentationCurrent(ticket) && startupCanPresent.current;
      void call<{ workScene: WorkScene }>("runs.inspect", {question:initialExecution.question})
        .then(({workScene}) => {
          if (!isCurrent()) return;
          if (!workScene.messages.some(message => message.id === workScene.root && message.role === "用户")) {
            forgetExecutionLocation(initialExecution.question);
            return;
          }
          stream.reconcile({messages:workScene.messages, streams:workScene.streams, items:[], memories:[], tasks:[]}, requestRevision);
          if (workScene.root !== initialExecution.question) rememberExecutionLocation(workScene.root,true);
          setRestoredExecution(workScene);
          setUtility({kind:"execution",question:workScene.root});
        })
        .catch(error => {
          if (!isCurrent()) return;
          if (errorText(error).includes("没有找到这个工作现场")) forgetExecutionLocation(initialExecution.question);
          if (initial.document) contentHost.openResource(initial.document,true);
          else if (!initial.activeConversation) setStandby(true);
        }).finally(() => { startupExecutionProbe.current = false; });
      return;
    }
    // A cold launch can restore a full-width reading scene, never an ordinary
    // side preview or an executable web surface, and only from authoritative refs.
    if (!canResumeWork && !initial.pending && initial.document && !contentHost.session && !utility
        && panel === "对话" && workspaceTaskRevision.current === 0) {
      contentHost.openResource(initial.document, true);
    } else if (!canResumeWork && !initial.pending && !initial.activeConversation && !contentHost.session && !utility
        && panel === "对话" && workspaceTaskRevision.current === 0) {
      setStandby(true);
    }
  }, [startupResolved, loaded, online, data, input, analysisView, selectedWorkspace, missingWorkspace, workspaceTask, panel, contentHost, utility, initialDocument, initialExecution, decisionPending, invalidatePresentation, isPresentationCurrent, stream]);
  useEffect(() => {
    if (!startupResolved || startupExecutionProbe.current || utility || panel !== "对话") return;
    const document = contentHost.session?.view;
    rememberPrimaryDocument(!analysisView &&
      document?.kind === "resource" ? document.resource : undefined);
  }, [startupResolved, utility, panel, contentHost.session, analysisView]);

  function resetPausedScene() {
    contentHost.discardParked();
    setPausedScene(null);
  }
  const analysisOrigin = useRef<ReadingAnchor | null>(null);
  function exitAnalysisView() {
    workspaceTaskRevision.current++;
    invalidatePresentation();
    if (rootWorkspace) {
      setPausedScene("work");
    } else if (contentHost.session) {
      contentHost.pausePreview();
      setPausedScene("preview");
    }
    if (analysisOrigin.current) restoreScroll.current = analysisOrigin.current;
    analysisOrigin.current = null;
    setAnalysisView(false);
    requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
  }
  function resumeScene() {
    workspaceTaskRevision.current++;
    invalidatePresentation();
    if (pausedScene === "work" && selectedWorkspace) {
      analysisOrigin.current = readAnchor(thread.current);
      if (contentHost.session) contentHost.pausePreview();
      setAnalysisView(true);
    } else contentHost.resumePreview();
    setPausedScene(null);
    requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
  }
  function dismissWorkspaceForNavigation() {
    workspaceTaskRevision.current++;
    setAnalysisView(false);
    analysisOrigin.current = null;
  }
  const showWorkspaceProgress = panel === "对话" && loaded && online && !decisionPending
    && anchor === null && !data.newer && !focusedPreview && workspaceProgress.length > 0;

  const preferences = useSettings(panel === "设置", online);
  const followOutput = useReadingPosition({
    thread, followTail, restoreScroll, messages: data.messages, anchor, panel, focusedPreview, analysisView, utility, transcript,
  });

  function invalidateNavigation() {
    setStartupAttention(undefined);
    workspaceTaskRevision.current++;
    invalidatePresentation();
  }

  function openUtility(view: NonNullable<typeof utility>) {
    invalidateNavigation();
    if (!utility) utilityPosition.current = {
      anchor: readAnchor(thread.current), top: thread.current?.scrollTop ?? 0,
      trigger: document.activeElement instanceof HTMLElement && layoutRoot.current?.contains(document.activeElement)
        ? document.activeElement : undefined,
    };
    setShowUtilityResource(false);
    setUtility(view);
  }
  function showTranscript(next = true) {
    invalidateNavigation();
    if (next && focusedPreview) {
      transcriptFromPreview.current = true;
      contentHost.pausePreview();
    }
    if (utility) leaveUtilityForResult();
    setStandby(false);
    setAnchor(null);
    followTail.current = true;
    if (pageEnd.current !== null) page(null);
    if (!next && keepHistory.current) page(null);
    setTranscript(next);
    if (!next && transcriptFromPreview.current) {
      transcriptFromPreview.current = false;
      contentHost.resumePreview();
    }
    requestAnimationFrame(() => (next ? thread.current : editor.current)?.focus({preventScroll:true}));
  }
  function openExecution(question: number) {
    setTranscript(false);
    openUtility({kind:"execution",question});
    const location = readExecutionLocation();
    rememberExecutionLocation(question,true,location?.question === question ? location.selection : undefined);
    setRestoredExecution(undefined);
  }
  function showDiscoveries() {
    if (utility?.kind === "discoveries" || utility?.kind === "discovery") return;
    beforeDiscoveries.current = utility;
    if (focusedPreview) {
      discoveryPausedPreview.current = true;
      contentHost.pausePreview();
    }
    setRestoredExecution(undefined);
    const fromDiscoveryControl = document.activeElement?.closest(".discovery-notice, [data-discovery-entry]");
    openUtility({kind:"discoveries"});
    if (!utility && utilityPosition.current && fromDiscoveryControl) utilityPosition.current.returnToDiscoveryEntry = true;
  }
  function leaveDiscoveries() {
    const previous = beforeDiscoveries.current;
    const resume = discoveryPausedPreview.current;
    discoveryPausedPreview.current = false;
    setShowUtilityResource(Boolean(previous && resume));
    setUtility(previous);
    beforeDiscoveries.current = null;
    if (resume) contentHost.resumePreview();
  }
  function closeUtility() { invalidateNavigation();
    if (utility?.kind === "discovery") discoveryReturn.current = utility.item;
    if (utility?.kind === "discoveries") { leaveDiscoveries(); return; }
    if (utility?.kind === "discovery") {
      setUtility({kind:"discoveries"});
      return;
    }
    if (utility?.kind === "execution") { rememberExecutionLocation(); setRestoredExecution(undefined); }
    setShowUtilityResource(false); setUtility(null);
  }
  function leaveUtilityForResult() {
    if (utility?.kind === "execution" || beforeDiscoveries.current?.kind === "execution") {
      rememberExecutionLocation(); setRestoredExecution(undefined);
    }
    beforeDiscoveries.current = null;
    if (discoveryPausedPreview.current) {
      discoveryPausedPreview.current = false;
      contentHost.discardParked();
    }
    utilityPosition.current = null; setShowUtilityResource(false); setUtility(null);
  }
  function jumpFromUtility(id: number) {
    leaveUtilityForResult();
    // An explicit jump must reveal the answer, even while a narrow PDF preview owns the viewport.
    contentHost.closeVisible?.();
    dismissWorkspaceForNavigation();
    locate(id);
  }
  useLayoutEffect(() => {
    if (utility || !utilityPosition.current) return;
    const { anchor: previous, top, trigger, returnToDiscoveryEntry } = utilityPosition.current;
    utilityPosition.current = null;
    const view = thread.current;
    if (view && (!previous || !restoreReadingAnchor(view, previous))) view.scrollTop = top;
    (trigger?.isConnected ? trigger : (returnToDiscoveryEntry && discoveryEntry.current) || editor.current)?.focus({ preventScroll: true });
  }, [utility]);
  useLayoutEffect(() => {
    const id = discoveryReturn.current;
    const root = layoutRoot.current;
    if (utility?.kind !== "discoveries" || !root) return;
    discoveryReturn.current = undefined;
    const target = Array.from(root.querySelectorAll<HTMLElement>("[data-discovery-inspect]"))
      .find(el => id && el.dataset.discoveryInspect === id && el.getClientRects().length);
    const heading = Array.from(root.querySelectorAll<HTMLElement>("[data-discovery-heading]"))
      .find(el => el.getClientRects().length);
    (target ?? heading)?.focus({ preventScroll: true });
  }, [utility]);
  useEffect(() => {
    if (utility?.kind === "history" && decisionPending) setUtility(null);
  }, [utility, decisionPending]);
  useEffect(() => {
    if (modals.length || panel !== "对话") return;
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return;
      if (event.key === "Escape" && utility && !focusedPreview) {
        event.preventDefault(); closeUtility();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [utility, modals.length, panel, online, decisionPending, focusedPreview]);
  function openSettings() {
    invalidateNavigation();
    setSettingsOpened(true);
    setPanel("设置");
  }
  function backToChat() {
    setPanel("对话");
    requestAnimationFrame(() => settingsEntry.current?.focus({preventScroll: true}));
  }
  function locate(id: number) {
    transcriptFromPreview.current = false;
    setTranscript(true);
    setStandby(false);
    setStartupAttention(undefined);
    if (analysisView) dismissWorkspaceForNavigation();
    invalidatePresentation();
    restoreScroll.current = null;
    setPanel("对话");
    setAnchor(id);
    if (!data.messages.some((m) => m.id === id)) page(id);
  }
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
  }, [refresh]);
  function retryFeedback(question: ChatMessage, inPlace = false) {
    const pending = pendingRetries.has(question.id);
    return <>
      <span role="status">{pending ? "正在重试…" : question.detail.error
        || (inPlace ? "这条追问没有完成。" : "这条回答没有完成。")}</span>{" "}
      <Button variant={inPlace ? "quiet" : "bare"} type="button" disabled={!online || busy || pending}
        aria-label={inPlace ? "重试当前追问" : undefined} onClick={() => void retry(question.id, inPlace)}>重试</Button>
    </>;
  }
  function failedFollowUp(question: ChatMessage) {
    return <div className="workspace-retry">{retryFeedback(question, true)}</div>;
  }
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
  function activeTable() {
    const view = contentHost.session?.view;
    return view?.kind === "resource" && /\.(csv|xlsx)$/i.test(view.resource.name)
      ? {key: view.key, resource: view.resource} : undefined;
  }
  function openTablePanel(id: number, block: number, text?: string) {
    if (utility) leaveUtilityForResult();
    const ticket = invalidatePresentation();
    const revision = ++composerRevision.current;
    if (text) setInput("");
    setNotice("");
    setInFlight(count => count + 1);
    void call<{part: Panel}>("panel.open_table", {id, block, ...(text ? {text} : {})}).then(({part}) => {
      if (!isPresentationCurrent(ticket)) return;
      setStandby(false);
      if (text) setTranscript(false);
      contentHost.panelPreview.show(part, id, block);
    }).catch(error => {
      if (isPresentationCurrent(ticket)) {
        if (text && composerRevision.current === revision) setInput(value => value || text);
        setNotice(errorText(error));
      }
    }).finally(() => setInFlight(count => count - 1));
  }
  function openTable(command: NonNullable<ReturnType<typeof tableIntent>>) {
    const isTable = (ref: ResourceReference) => ref.kind === "document" && /\.(?:csv|xlsx)$/i.test(ref.name);
    const current = contentHost.session?.view;
    const active = current?.kind === "resource" && isTable(current.resource) ? current.resource : undefined;
    const selected = anchor === null ? undefined : data.messages.find(message => message.id === anchor);
    const inAnalysis = rootWorkspace?.kind === "structured"
      ? [...(rootWorkspace.snapshot.evidence ?? []), ...rootWorkspace.snapshot.rows.flatMap(row => row.evidence)]
          .flatMap(item => item.resource ? [item.resource] : []).filter(isTable) : [];
    const refs = (mt?: ChatMessage) => mt?.resources?.filter(isTable) ?? [];
    const available = data.messages.flatMap(m => refs(m));
    const currentAnswer = selected?.role === "云仪" ? selected
      : [...data.messages].reverse().find(message => message.role === "云仪");
    const currentRefs = [...refs(currentAnswer), ...refs(selected),
      ...refs(data.messages.find(message => message.id === currentAnswer?.reply_to))];
    const containsTable = (node: Panel["layout"]): boolean => node.type === "table"
      || ("children" in node && node.children.some(containsTable));
    const panelTables = (currentAnswer?.detail.components ?? []).flatMap((part, block) =>
      containsTable(part.layout) ? [block] : []);
    if (!command.name && !active && !inAnalysis.length && !currentRefs.length && currentAnswer && panelTables.length) {
      if (panelTables.length === 1) openTablePanel(currentAnswer.id, panelTables[0], input.trim());
      else setNotice("当前结果有多个表格，请点选要打开的那一个。");
      return;
    }
    const group = command.name
      ? available.filter(ref => ref.name.toLocaleLowerCase() === command.name.toLocaleLowerCase())
      : active ? [active] : inAnalysis.length ? inAnalysis
        : currentRefs;
    const matches = [...new Map(group.map(ref => [ref.id + "/" + ref.version, ref])).values()];
    if (matches.length !== 1) {
      setNotice(matches.length ? "有多份表格符合，请从结果或对话记录点选一份。"
        : "没有找到已登记的表格。可以先选择文件，或从对话记录打开已有表格。");
      return;
    }
    const [target] = matches;
    openContentRequest(input.trim(), "table", "temporary", {kind:"resource",id:target.id,version:target.version});
  }
  function placeContent(target:ContentTarget, placement:Placement, automatic = false) {
    // Result-in-place, temporary reading, and explicit task switches share the
    // same host. The actual renderer depends on target, never on placement.
    if (utility && placement !== "switch") setShowUtilityResource(true);
    if (placement === "switch") {
      if (!switchOrigin.current) {
        switchOrigin.current = {analysis:analysisView,preview:Boolean(contentHost.session),utility};
        if (contentHost.session) contentHost.pausePreview();
      }
      if (utility) leaveUtilityForResult();
      if (analysisView) {
        setAnalysisView(false);
        setPausedScene(selectedWorkspace ? "work" : null);
      }
    }
    if (!automatic || !focusedPreview) setVisiblePane(automatic ? "content" : "preview");
    contentHost.openContent(target,placement,automatic,placement === "temporary");
  }
  function openContentRequest(text:string,kind:string,placement:Placement,target?:TargetRequest,assist=false) {
    const ticket = invalidatePresentation();
    const revision = ++composerRevision.current;
    setInput("");
    setNotice("");
    setContentChoices(null);
    setInFlight(count=>count+1);
    setPresentationWait({ticket,label:kind === "web" ? "正在打开网页" : kind === "table" ? "正在打开表格" : "正在打开原文"});
    void call<{id?:number;target?:ContentTarget;placement?:Placement;choices?:{target:ContentTarget;label:string;source:number}[];notice?:string}>(
      "workspace.open_content",{text,kind,placement,target,assist},
    ).then(result=>{
      if (!isPresentationCurrent(ticket)) return;
      if (result.target) {
        setStandby(false);
        setTranscript(false);
        placeContent(result.target,placement === "temporary" ? result.placement ?? placement : placement);
      } else {
        setContentChoices(result.choices?.length ? {text,kind,placement,items:result.choices} : null);
        setNotice(result.notice || "找到多个可能目标，选一个在云仪里打开。");
      }
    }).catch(error=>{
      if (isPresentationCurrent(ticket)) {
        if (composerRevision.current === revision) setInput(previous=>previous || text);
        setNotice(errorText(error));
      }
    }).finally(()=>{
      setInFlight(count=>count-1);
      setPresentationWait(current=>current?.ticket===ticket ? undefined : current);
    });
  }
  function dismissContent() {
    const origin = switchOrigin.current;
    if (origin) {
      switchOrigin.current = undefined;
      contentHost.closeVisible?.();
      if (origin.preview) contentHost.resumePreview();
      if (origin.analysis) setAnalysisView(true);
      if (origin.utility) {
        openUtility(origin.utility);
        if (origin.preview) setShowUtilityResource(true);
      }
      setPausedScene(null);
    } else contentHost.closeVisible?.();
  }
  function changeContentLayout(edit:LayoutEdit) {
    if (!focusedPreview) return;
    if ((edit !== "temporary" && edit !== "undo") && !canKeepBase) {
      setNotice("目前只有一份内容。打开工作台后可以对照排列。");
      return;
    }
    setVisiblePane("preview");
    contentHost.changeLayout(edit);
  }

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
    const viewedTable = !research && !drafts.length && !decisionPending && online ? activeTable() : undefined;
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

  function handleWorkspaceCommand(viewedTable: ReturnType<typeof activeTable>): boolean {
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
      openUtility(background ? { kind: "background", visit: ++utilityVisit.current } : { kind: "tasks" });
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
      const {key, resource} = viewedTable;
      const text = input.trim();
      const ticket = invalidatePresentation();
      const revision = ++composerRevision.current;
      setInput("");
      setNotice("");
      setInFlight(count => count + 1);
      void call("workspace.open_content", {kind:"table", target:{kind:"resource",id:resource.id,version:resource.version}, text})
        .then(() => {
          if (!isPresentationCurrent(ticket)) return;
          setTableMonths(previous => new Map(previous).set(key, months));
          setTableFollow(undefined);
        }).catch(error => {
          if (!isPresentationCurrent(ticket)) return;
          if (composerRevision.current === revision) setInput(draft => draft || text);
          setNotice(errorText(error));
        }).finally(() => setInFlight(count => count - 1));
      return true;
    }
    const table = !decisionPending && online ? tableIntent(input) : null;
    if (table) { openTable(table); return true; }
    return false;
  }

  function handleNavigationCommand(): boolean {
    const navigation = !decisionPending ? workspaceIntent(input) : null;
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
    if (open && navigation?.kind !== "source") {
      if (!online) { setNotice("连接本地核心后才能打开内容。"); return true; }
      const view = contentHost.session?.view;
      const current = view?.kind === "resource" ? {kind:"resource" as const,resource:view.resource}
        : view?.kind === "web" ? {kind:"web" as const,url:view.url} : undefined;
      if (!open.url && open.recent && current?.kind === "web" && open.kind === "web") {
        setInput("");
        if (open.placement === "compare" || open.placement === "stack") changeContentLayout(open.placement);
        return true;
      }
      const focusedResult = rootWorkspace?.snapshot.id;
      const sourceMessage = focusedResult !== undefined && data.messages.some(message => message.id === focusedResult && message.role === "云仪")
        ? focusedResult : anchor ?? ([...reading].reverse().find(message => message.role === "云仪" && message.status === "完成")?.id);
      // A structured workbench's original is its evidence, never its exported
      // internal snapshot. Prefer evidence from the current version.
      const structuredSource = !open.url && open.kind === "source" && open.recent
        && rootWorkspace?.kind === "structured" ? rootWorkspace.snapshot : undefined;
      const sources = new Map<string,ResourceReference>();
      if (structuredSource) {
        for (const item of [...(structuredSource.evidence ?? []), ...structuredSource.rows.flatMap(row => row.evidence)]) {
          const ref = item.resource;
          if (ref && ["web", "pdf", "document", "code"].includes(ref.kind)) sources.set(resourceKey(ref), ref);
        }
        // Empty-result CSV workbenches still have their registered original attachment.
        if (!sources.size && structuredSource.domain === "csv")
          for (const ref of data.messages.find(message => message.id === structuredSource.id)?.resources ?? [])
            if (/\.(?:csv|xlsx)$/i.test(ref.name)) sources.set(resourceKey(ref), ref);
      }
      const evidenceOptions = Array.from(sources.values(), resource => ({
        target:{kind:"resource" as const,resource},label:resource.name,source:structuredSource!.id,
      }));
      const explicit = structuredSource ? (evidenceOptions.length === 1 ? {
        kind:"resource" as const,id:evidenceOptions[0].target.resource.id,version:evidenceOptions[0].target.resource.version,
      } : undefined) : contextualTarget(open, data.messages, current, sourceMessage);
      if (!explicit && open.kind === "source" && open.recent) {
        const options = structuredSource ? evidenceOptions : contextualSources(data.messages, sourceMessage);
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
    const edit = !decisionPending && focusedPreview ? layoutCommand(input) : undefined;
    if (edit) { setInput(""); setNotice(""); changeContentLayout(edit); return true; }
    if (focusedPreview && !decisionPending && needsLayoutPlanner(input)) {
      if (!online) { setNotice("连接本地核心后才能判断布局。"); return true; }
      const text = input.trim();
      const ticket = invalidatePresentation();
      const revision = ++composerRevision.current;
      setInput("");
      setNotice("");
      setInFlight(count=>count+1);
      setPresentationWait({ticket,label:"正在调整布局"});
      void call<{edit:unknown}>("workspace.plan_layout",{text,placement:contentHost.layout.placement})
        .then(({edit:hint})=>{
          if (!isPresentationCurrent(ticket)) return;
          if (isLayoutEdit(hint)) changeContentLayout(hint);
          else setNotice("还不能确定要怎么排，可以说「并排」「移到下面」或「网页宽一点」。");
        }).catch(error=>{
          if (isPresentationCurrent(ticket)) {
            if (composerRevision.current === revision) setInput(previous=>previous || text);
            setNotice(errorText(error));
          }
        }).finally(()=>{
          setInFlight(count=>count-1);
          setPresentationWait(current=>current?.ticket===ticket ? undefined : current);
        });
      return true;
    }

    if (navigation?.kind === "transcript") {
      composerRevision.current++;
      setInput("");
      if (!transcript) showTranscript();
      return true;
    }
    if (navigation) { handleWorkspaceIntent(navigation); return true; }
    const historicalQuery = historicalIntent(input);
    if (historicalQuery && !decisionPending) {
      composerRevision.current++;
      setInput("");
      openUtility({ kind: "history", ...historicalQuery, visit: ++utilityVisit.current });
      return true;
    }
    return false;
  }

  function sendQuestion(research: ReturnType<typeof matchingResearch>, viewedTable: ReturnType<typeof activeTable>) {
    if (!online || activeAction.current || (!input.trim() && !drafts.length)) return;
    setStandby(false);
    setStartupAttention(undefined);
    const text = input.trim() || "请看这张图片。";
    const explicitChat = !drafts.length && /^(?:先)?(?:闲聊一下|聊聊|换个话题)[：:\s、，]*/.test(text);
    const activeExecution = utility?.kind === "execution" && !explicitChat && !drafts.some(draft => draft.kind === "analysis")
      ? utility.question : undefined;
    if (!activeExecution) rememberExecutionLocation();
    if (utility && !activeExecution) leaveUtilityForResult();
    if (!research && submitParallel(text, Boolean(drafts.length || focus || panelFocus), () => {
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
    }, refresh, activeExecution)) return;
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
    const tableSubmission = tableContext && {key: tableContext.key, text, after: latestQuestion(data.messages)?.id ?? 0};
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
        after: latestQuestion(data.messages)?.id ?? 0,
      });
    }
    if (transcript) {
      setTranscript(false);
      if (rootWorkspace) exitAnalysisView();
    }
    const submitted = {
      text,
      after: latestQuestion(data.messages)?.id ?? 0,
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
    void call<ChatSendResult>("chat.send", {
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
      ...(structuredSubmission ? {
        structured_files: sending.map(({ name, content_base64 }) => ({ name, content_base64 })),
      } : sending.length ? {
        attachments: sending.map(({ name, media_type, content_base64 }) => ({ name, media_type, content_base64 })),
      } : {}),
    }).catch(error => {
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
      const intent = decidePresentation(result, { structured: selectedStructured, analysis: selectedTask });
      const companion = result.workspace_companion;
      const presentCompanion = () => {
        if (companion && (companion.placement === "compare" || companion.placement === "stack")) {
          placeContent(companion.target, companion.placement, true);
        }
      };
      if (intent.kind === "extend" && canPresent()) {
        const previous = foregroundQuestion(data.messages, submittedIntent);
        const reply = [...data.messages].reverse().find(message => message.role === "云仪"
          && message.reply_to === previous?.id && presentableReply(message));
        if (reply) setRelatedReading(reply.id);
      }
      if (intent.kind === "composition") {
        if (canPresent() && sameWorkspaceScope(visibleWorkspace.current, intent.scope)) {
          arrangeResults(intent.arrangement);
        }
        // Layout does not change business data; the reply's regular events
        // already refresh it. Avoid a full timeline request on this hot path.
        return;
      }
      if (intent.kind === "workspace" && canPresent()) {
        // Do not take down a usable workbench just to show an empty new one.
        await refresh();
        if (!canPresent() || suppressedReplies.current.has(result.id)) return;
        resetPausedScene();
        analysisOrigin.current = readAnchor(thread.current);
        contentHost.closeVisible?.();
        setTranscript(false);
        setWorkspaceFollow(undefined);
        focusWorkspaceTask(intent.task);
        setAnalysisView(true);
        presentCompanion();
        return;
      }
      // A simultaneous stream/Surface event can supersede refresh without
      // superseding this explicit user intent. Resolve its authoritative
      // target once without republishing the timeline or overwriting a newer view.
      const refreshed = await refresh();
      const snapshot = refreshed ?? (canPresent() && (intent.kind === "panel" || intent.kind === "utility" || companion)
        ? await call<TimelineData>("timeline", {at:pageEnd.current, compact: true}) : undefined);
      if (!canPresent() || suppressedReplies.current.has(result.id)) return;
      if (intent.kind === "locate") {
        locate(intent.id);
      } else if (intent.kind === "utility") {
        if (!snapshot || snapshot.newer || !snapshot.messages.some(message => message.role === "用户" && message.id === result.id)
            || (snapshot.surfaces ?? []).some(requiresDecision)) return;
        setRelatedReading(relatedReading);
        if (intent.view === "tasks") openUtility({ kind: "tasks" });
        else if (intent.view === "background") openUtility({kind:"background",visit:++utilityVisit.current});
        else if (intent.view === "discoveries") {
          showDiscoveries();
        }
        else if (intent.view === "history" || intent.view === "resume_history") {
          openUtility({ kind: "history", query: intent.query, direct: false,
            presentation: intent.view === "resume_history" ? "resume" : "inspect", visit: ++utilityVisit.current });
        } else if (rootWorkspace) {
          const matchesVersion = rootWorkspace.kind === "structured"
            ? snapshot.structuredAnalyses?.some(item => item.id === rootWorkspace.snapshot.id
              && item.version === rootWorkspace.snapshot.version)
            : snapshot.workbenches?.some(item => item.id === rootWorkspace.snapshot.id
              && item.version === rootWorkspace.snapshot.version);
          if (!matchesVersion) return;
          setTaskSourceVisible(true);
        } else setNotice("当前没有可展示的工作台数据。");
      } else if (companion) {
        // The verified target is independent of the answer's text/inline chart.
        // Keep the host position without opening a second standalone page.
        const completed = snapshot?.messages.some(message => message.reply_to === result.id && message.role === "云仪" && message.status === "完成");
        if (completed && !snapshot?.newer && !(snapshot?.surfaces ?? []).some(requiresDecision)) presentCompanion();
      } else if (intent.kind === "panel") {
        if (snapshot) presentPanel(ticket, result, snapshot);
      }
    }).catch(error => setNotice(errorText(error)))
      .finally(() => setInFlight(count => count - 1));
  }
  function revealAnalysis(kind: "analysis" | "structured", id: number) {
    setTranscript(false);
    if (pausedScene === "work" && workspaceTask?.kind === kind && workspaceTask.id === id) {
      resumeScene();
      return;
    }
    resetPausedScene();
    analysisOrigin.current = readAnchor(thread.current);
    contentHost.closeVisible?.();
    focusWorkspaceTask({ kind, id });
    setAnalysisView(true);
  }
  function chooseSuggestion(item: DiscoveryItem) {
    if (input || drafts.length || missingDrafts.length || filesReading || focus || panelFocus || !online || activeAction.current || decisionPending) return;
    composerRevision.current++;
    discoveryDraft.current = researchDraft(item);
    setInput(item.draft);
    // Returning from a detail is not the same as choosing its research action.
    // Keep the old reading anchor; leave the entire discovery/utility stack.
    invalidateNavigation();
    discoveryReturn.current = undefined;
    beforeDiscoveries.current = null;
    if (discoveryPausedPreview.current) {
      discoveryPausedPreview.current = false;
      setPausedScene("preview");
    }
    if (rootWorkspace) exitAnalysisView();
    setShowUtilityResource(false);
    setUtility(null);
    setTranscript(false);
    requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
  }
  const selection = useReplySelection({
    session, submittedIntent, relatedReading, transcript, suppressedReplies,
    showCommand: utility?.kind !== "execution" && utility?.kind !== "tasks",
  });
  const {
    messages, reading, answerByQuestion, candidate, hasLiveResult, displayCandidate, foregroundWaiting,
    activeCommand, activeStep, commandCount, backgroundHandoff,
  } = selection;
  const sharedQuestion = newerSharedQuestion(messages, submittedIntent);
  // An explicitly browsed scene stays put. Only the idle, current reading
  // surface follows another client's new question, without altering drafts.
  const sharedReady = !!sharedQuestion && !sendingQuestion && !utility && !focusedPreview
    && !transcript && !analysisView && panel === "对话" && !rootWorkspace
    && !modals.length && pageEnd.current === null;
  useEffect(() => {
    if (!sharedReady || !followTail.current || relatedReading !== undefined) return;
    setSubmittedIntent(undefined);
    setStandby(false);
  }, [sharedReady, sharedQuestion?.id, relatedReading]);
  useEffect(()=>{
    if (!retainUntilResult || !candidate || !displayCandidate) return;
    if (retainUntilResult.submission !== latestSubmission.current || !isPresentationCurrent(retainUntilResult.ticket)
        || suppressedReplies.current.has(candidate.id)) return;
    // Keep special presentation decisions in control of their own approved layouts.
    if (candidate.status === "已取消" || candidate.status === "失败" || !focusedPreview) return;
    contentHost.pausePreview();
    setPausedScene("preview");
    if (analysisView) setAnalysisView(false);
    setRetainUntilResult(undefined);
  },[retainUntilResult,candidate,displayCandidate,isPresentationCurrent,focusedPreview,contentHost,analysisView]);
  // Only this work's message/run revisions can invalidate an already loaded scene.
  // Feed arrivals, discovery and unrelated messages must not refetch it.
  const executionRevision = useMemo(() => {
    if (utility?.kind !== "execution") return "";
    const ids = new Set(data.messages.flatMap(m => m.role === "用户"
      && (m.id === utility.question || m.detail.work_scene === utility.question) ? [m.id] : []));
    return JSON.stringify([
      data.messages.filter(m => ids.has(m.reply_to ?? m.id)).map(m => [m.id, m.status]),
      (data.surfaces ?? []).filter(surface => surface.message != null && ids.has(surface.message))
        .map(surface => [surface.id, surface.revision]),
    ]);
  }, [utility, data.messages, data.surfaces]);
  const startupDecision = online && !utility && !modals.length && startupAttention
    ? data.surfaces?.find(surface => surface.id === startupAttention && requiresDecision(surface))
    : undefined;
  const discoveryItems = data.discovery?.items ?? [];
  const discoveryEligible = loaded && online && !decisionPending && !data.newer && !transcript && discoveryItems.length > 0;
  const welcome = !focusedPreview && !utility && !rootWorkspace && !startupDecision && loaded && online
    && !transcript && (standby || (messages.length === 0 && !data.older && !data.newer))
    && !(data.streams?.length) && !sendingQuestion && !data.tasks.length && !decisionPending;

  const nativeCaption = isTauri() && !mobileClient();
  const workspacePending = analysisView && Boolean(workspaceTask) && !selectedWorkspace && loaded
    && (workspaceTask?.kind !== missingWorkspace?.kind || workspaceTask?.id !== missingWorkspace?.id);
  const canKeepBase = Boolean(utility || rootWorkspace || workspacePending || messages.some(message=>message.role==="云仪"));
  const layout = useWorkspaceLayout({
    base: utility ? "utility" : welcome ? "standby" : (rootWorkspace || workspacePending) && !transcript ? "workspace" : "reading",
    hasContent:canKeepBase, preview:focusedPreview, placement:contentHost.layout.placement,
  });
  const { scene, sceneGrid, setVisiblePane } = layout;
  const { joined, baseVisible, previewVisible, expanded } = scene;
  const threadVisible = panel === "对话" && scene.readingVisible;
  const arrangement = workspaceTask ? arrangements.get(workspaceTaskKey(workspaceTask)) : undefined;
  const canArrange = rootWorkspace?.kind === "analysis" || Boolean(rootWorkspace?.kind === "structured"
    && rootWorkspace.snapshot.visual && rootWorkspace.snapshot.rows.length);
  const displayArrangement = rootWorkspace?.kind === "analysis"
    ? (rawVisible ? arrangement ?? "compare" : "flow") : arrangement;
  const activePanel = contentHost.panelPreview.open;
  const panelInThread = Boolean(activePanel && reading.some(message => message.id === activePanel.messageId
    && message.detail.components?.[activePanel.block ?? 0]?.title === activePanel.part.title));
  const followQuestion = rootWorkspace && workspaceFollow?.key === workspaceTaskKey({
    kind: rootWorkspace.kind, id: rootWorkspace.snapshot.id,
  }) ? foregroundQuestion(messages, submittedIntent) : undefined;
  const showFollowQuestion = followQuestion && followQuestion.id > (workspaceFollow?.after ?? 0) ? followQuestion : undefined;
  const followAnswer = showFollowQuestion && answerByQuestion.get(showFollowQuestion.id);
  const localAnalysisReply = followAnswer && Boolean(followAnswer.detail.structured || followAnswer.detail.workbench);
  const tableQuestion = tableFollow && tableFollow.key === activeTable()?.key
    ? messages.find(message => message.role === "用户" && message.id > tableFollow.after && (tableFollow.question === undefined
      ? !message.body_preview && message.body === tableFollow.text : message.id === tableFollow.question))
    : undefined;
  const tableAnswer = tableQuestion && answerByQuestion.get(tableQuestion.id);
  const reviewingDiscovery = utility?.kind === "discoveries" || utility?.kind === "discovery";
  const discoveryAvailable = discoveryEligible && !reviewingDiscovery;
  const discoveryNotice = useDiscoveryNotice(discoveryItems,
    discoveryAvailable && panel === "对话" && !(nativeCaption && focusedPreview && contentHost.session?.view.kind === "web"),
    Boolean(reviewingDiscovery && online && !decisionPending));
  // The card and the toolbar entry are two states of the same inbox.
  const showingDiscoveryNotice = discoveryNotice.items.length > 0;
  const discoveryAsAction = discoveryAvailable && !showingDiscoveryNotice;
  const hadDiscoveryItems = useRef(false);
  useEffect(() => {
    if (utility?.kind !== "discoveries") { hadDiscoveryItems.current = false; return; }
    if (discoveryItems.length) hadDiscoveryItems.current = true;
    else if (hadDiscoveryItems.current && !busy) leaveDiscoveries();
  }, [utility, discoveryItems.length, busy]);
  const onThreadScroll = useThreadResize(thread, followTail, threadVisible);
  // Keep WebView2 and the detachable preview out of the floating layer.
  const floatingEntry = threadVisible && !welcome && !focusedPreview && !utility && !rootWorkspace;
  useFloatingEntry(floatingEntry, thread, conversationEntry, followTail);
  return (
    <WebLinkContext.Provider value={openWebLink}>
    <WorkspaceLayout
      className="layout"
      root={layoutRoot} thread={thread} editor={editor} followTail={followTail}
      expanded={panel === "对话" && expanded}
      showProgress={threadVisible && showWorkspaceProgress}
      dialogOpen={online && modals.length > 0}
      data-connection={connection}
    >
      <CopyContextMenu />
      <header className="toolbar" data-native-caption={nativeCaption || undefined}>
        <span className="native-caption-palette" ref={titlebarPalette} hidden />
        {!nativeCaption && <div className="brand"><BrandMark />云仪</div>}
        {!focusedPreview && !utility && !transcript && rootWorkspace && panel === "对话" && <WorkspaceObjective key={rootWorkspace.snapshot.id} workspace={rootWorkspace} />}
        {panel === "对话" ? <div className="toolbar-actions">
          {focusedPreview ? null : utility ? <Button variant="quiet" className="workspace-root-exit" onClick={closeUtility}>
            <Icon name="back" size="toolbar" />{utility.kind === "discoveries" || utility.kind === "discovery" ? "返回" : "返回对话"}
          </Button> : transcript ? <Button variant="quiet" className="workspace-root-exit" onClick={() => showTranscript(false)}>
            <Icon name="back" size="toolbar" />返回现场
          </Button> : rootWorkspace
            ? <Button variant="quiet" className="workspace-root-exit" onClick={exitAnalysisView}>返回对话</Button>
            : pausedScene && !decisionPending && <Button variant="quiet" className="workspace-root-exit" onClick={resumeScene}>
              {pausedScene === "work" ? "继续工作" : "继续查看"}
            </Button>}
          {discoveryAsAction && <Button variant="quiet" className="workspace-root-exit" data-discovery-entry ref={discoveryEntry}
            onClick={showDiscoveries}>发现 {discoveryItems.length}</Button>}
          {!transcript && !focusedPreview && !utility && canArrange && !decisionPending &&
            <Button variant="quiet" className="workspace-root-exit" onClick={() => arrangeResults(displayArrangement === "compare" ? "flow" : "compare")}>
              {displayArrangement === "compare" ? "上下阅读" : "并排对照"}
            </Button>}
          {sharedReady && <Button variant="quiet" className="workspace-root-exit"
            onClick={() => { setSubmittedIntent(undefined); setRelatedReading(undefined); setStandby(false); followTail.current = true; }}>最新回答</Button>}
          {import.meta.env.MODE !== "android" && nativeCaption && online && <MobileSetup/>}
          {mobileClient() && !utility && !focusedPreview && !transcript && <Button variant="quiet" className="workspace-root-exit" onClick={()=>openUtility({kind:"history",query:"",direct:true,visit:++utilityVisit.current})}>历史</Button>}
          {nativeCaption && online && <Button variant="quiet" className="workspace-root-exit"
            onClick={() => void call("web.open_local").catch(error => setNotice(errorText(error)))}>网页端</Button>}
          {browserClient() && <Button variant="quiet" className="workspace-root-exit"
            onClick={() => void logoutBrowser().catch(error => setNotice(errorText(error)))}>退出网页</Button>}
          <Button variant="quiet" className="toolbar-icon" ref={settingsEntry} onClick={openSettings} aria-label="设置" title="设置">
            <Icon name="settings" size="toolbar" />
          </Button>
        </div> : <Button variant="quiet" className="toolbar-back" onClick={backToChat}>
          <Icon name="back" size="toolbar" />返回对话
        </Button>}
      </header>
      <main id="chat-pane" className="chat-view" data-welcome={welcome || undefined}
        data-floating-entry={floatingEntry || undefined}
        data-workspace-layout={!utility && !focusedPreview && !transcript ? rootWorkspace?.kind : undefined}
        aria-label={expanded ? "工作空间" : "对话"} hidden={panel !== "对话"}>
        {showingDiscoveryNotice && <DiscoveryNotice items={discoveryNotice.items} count={discoveryItems.length}
          onClose={discoveryNotice.close} onOpen={showDiscoveries} />}
        <WorkspaceGrid layout={layout} contentHost={contentHost}>
        <WorkspaceSurfaces host={contentHost} visible={panel === "对话" && previewVisible}
          canArrange={canKeepBase && previewVisible} onLayout={changeContentLayout} onDismiss={dismissContent}
          tableMonths={tableMonths}
          response={tableQuestion && (presentableReply(tableAnswer) || hasLiveResult || tableQuestion.status === "失败") && <section className="table-reading-answer" aria-label="表格分析">
            <h2>表格分析</h2>
            {tableAnswer ? <MessageContent message={tableAnswer} stream={stream} onGrow={ignoreGrowth}
              visible={focusedPreview} resources={tableAnswer.resources} onOpen={contentHost.openResource}
              /> : null}
            {tableQuestion.status === "失败" && failedFollowUp(tableQuestion)}
          </section>}
          enabled={panel === "对话" && focusedPreview && !modals.length} panelInThread={panelInThread} />
        <div ref={mainContent} className="scene-base" hidden={!baseVisible}>
        <PanelFocusContext.Provider value={panelFocusPublisher}>
          <PanelExpandContext.Provider value={contentHost.panelPreview}>
          <ActiveResourcePreview.Provider value={contentHost.resourcePreview}>
        {!focusedPreview && !utility && !transcript && workspacePending &&
          <section className="workspace-root-view" aria-label="准备数据分析">
            <p className="workspace-loading" role="status">正在打开数据分析…</p>
          </section>}
        {selectedWorkspace && (rootWorkspace || pausedScene === "work") && <WorkspaceReveal key={selectedWorkspace.snapshot.id} animateIn={startupResolved}
          visible={baseVisible && !utility && !transcript && Boolean(rootWorkspace)}>
          {rootWorkspace && showWorkspaceProgress && <WorkspaceProgressSummary progress={workspaceProgress} />}
          <WorkspaceRoot workspace={selectedWorkspace} update={updateWorkbench}
          rawVisible={rawVisible} onInspectRows={inspectRaw}
          inspectEvidence={inspectEvidence} evidenceRow={evidenceRow} openEvidence={openEvidenceResource} structuredAction={structuredAction}
          arrangement={arrangement}
          response={showFollowQuestion && !localAnalysisReply && (presentableReply(followAnswer) || hasLiveResult || showFollowQuestion.status === "失败") && <section className="workspace-follow-answer" aria-label="当前追问">
            {followAnswer ? <MessageContent message={followAnswer} stream={stream} onGrow={ignoreGrowth}
              visible={!transcript && !focusedPreview && !utility && panel === "对话"} resources={followAnswer.resources}
              onOpen={contentHost.openResource} /> : null}
            {showFollowQuestion.status === "失败" && failedFollowUp(showFollowQuestion)}
          </section>} /></WorkspaceReveal>}
          <section
            className="thread" data-transcript={transcript || undefined} hidden={!threadVisible}
            aria-label={transcript ? "连续对话" : "当前回答"}
            tabIndex={transcript ? -1 : undefined}
            ref={thread}
            onScroll={onThreadScroll}
          >
          <WorkspaceProgressSummary progress={showWorkspaceProgress ? workspaceProgress : []} />
          <MessageList session={session} selection={selection} transcript={transcript}
            visible={panel === "对话"} followOutput={followOutput}
            periodViews={periodViews} setReplyPeriod={setReplyPeriod} onOpen={contentHost.openResource}
            openTablePanel={openTablePanel} revealAnalysis={revealAnalysis} retryFeedback={retryFeedback}
            openBackground={task => openUtility({ kind: "background", task, visit: ++utilityVisit.current })}
            setNotice={setNotice} />
          </section>
        {utility && <WorkspaceReveal key={`utility-${utility.kind}`} visible={baseVisible}>
        {utility.kind === "discoveries" && <section className="workspace-utility" aria-label="发现列表">
          <div className="utility-reading">
            {discoveryItems.length === 0 ? <DiscoveryEmpty />
            : <Discovery items={discoveryItems} draftBlocked={Boolean(input || drafts.length || missingDrafts.length || focus || panelFocus)} busy={busy || filesReading || decisionPending || !online}
              onDismiss={id => void run(() => call("discovery.dismiss", id === undefined ? {all:true} : {id}))}
              onInspect={item => setUtility({kind:"discovery",item})}
              onChoose={chooseSuggestion} />}
          </div>
        </section>}
        {utility.kind === "discovery" && <DiscoveryDetail
          item={data.discovery?.items.find(item => item.id === utility.item)}
          draftBlocked={Boolean(input || drafts.length || missingDrafts.length || focus || panelFocus)} busy={busy || filesReading || decisionPending || !online}
          onSource={openWebLink}
          onChoose={chooseSuggestion} />}
        {utility.kind === "background" && <WorkspaceBackground key={utility.visit}
          initial={utility.task} online={online} tasks={data.background ?? []}
          canEdit={!input && !drafts.length && !focus && !panelFocus}
          onEdit={task => {
            if (input || drafts.length || focus || panelFocus || !online) return;
            composerRevision.current++;
            setInput(`修改后台任务「${task.name}」（任务编号：${task.id}）：`);
            // Editing continues in the composer; keep the saved reading
            // position but don't restore focus to the reminder that opened it.
            if (utilityPosition.current) utilityPosition.current.trigger = undefined;
            editor.current?.focus({preventScroll:true});
            closeUtility();
          }}
          onReply={jumpFromUtility} onReconnect={() => void connect(true)} onRefresh={refresh} />}
        {utility.kind === "execution" && <WorkspaceExecution key={utility.question} question={utility.question}
          online={online} visible={!focusedPreview} revision={executionRevision} stream={stream}
          initial={restoredExecution?.root === utility.question ? restoredExecution : undefined}
          onOpen={resource => { setShowUtilityResource(true); contentHost.openResource(resource); }}
          onLocate={jumpFromUtility} onStop={stopReply} />}
        {utility?.kind === "tasks" && <WorkspaceTasks online={online} delegations={data.tasks}
          onReconnect={() => void connect(true)}
          onDelegation={id => {
            leaveUtilityForResult();
            if (analysisView) dismissWorkspaceForNavigation();
            setTranscript(true);
            requestAnimationFrame(() => {
              const row = document.getElementById(`delegation-${id}`);
              row?.scrollIntoView({ block: "center" }); row?.focus({ preventScroll: true });
            });
          }}
          onReply={jumpFromUtility} onExecution={openExecution}
          onAnalysis={id => { leaveUtilityForResult(); revealAnalysis("analysis", id); }} />}
        {utility?.kind === "history" && <WorkspaceHistory key={utility.visit}
          initial={utility.query} direct={utility.direct} presentation={utility.presentation} onTranscript={showTranscript}
          onJump={jumpFromUtility}
          onResume={(id, kind) => {
            if (kind === "turn") openExecution(id);
            else {
              leaveUtilityForResult();
              revealAnalysis(kind, id);
            }
          }}
          onResource={resource => { setShowUtilityResource(true); contentHost.openResource(resource); }} />}
        </WorkspaceReveal>}
          </ActiveResourcePreview.Provider>
          </PanelExpandContext.Provider>
        </PanelFocusContext.Provider>
        </div>
        </WorkspaceGrid>
        {welcome && <div className="welcome-copy">
          <span className="welcome-mark"><BrandMark /></span>
          <h1>今天想做什么？</h1>
          <p>从一个问题开始，也可以交给云仪一件要跟进的事。</p>
        </div>}
        <div className="conversation-entry" ref={conversationEntry}>
        {contentChoices && <section className="chat-notice" aria-label="选择要打开的内容">
          {contentChoices.items.map(({target,label,source},index) => <Button key={index} variant="quiet" onClick={() => {
            if (decisionPending || !online) return;
            openContentRequest(contentChoices.text, contentChoices.kind, contentChoices.placement, target.kind === "web"
              ? {kind:"web",url:target.url,source} : {kind:"resource",id:target.resource.id,version:target.resource.version});
          }}>{label}</Button>)}
        </section>}
        <ParallelNotice parallel={parallel} online={online} />
        {(notice || connection === "offline") && (
          <div className="chat-notice" role="status">
            <span>{notice || "暂时无法连接云仪。"}</span>
            {connection === "offline" && (
              <Button variant="bare" className="quiet" onClick={() => void connect(true)}>
                重新连接
              </Button>
            )}
            {notice && <Button variant="bare" type="button" className="quiet" onClick={() => {setNotice("");setContentChoices(null);}}>关闭提示</Button>}
          </div>
        )}
        {online && <span className="sr-only">本地核心已连接</span>}
        <PendingDecisions thread={thread} data={data} reading={reading} visible={panel === "对话"}
          startupDecision={startupDecision} clearStartup={() => setStartupAttention(undefined)}
          openModal={openModal} locate={locate} />
        <CommandStatus stream={stream} online={online} sending={(presentationWait ? inFlight > 1 : sendingQuestion) || workspacePending || foregroundWaiting}
          local={presentationWait && !presentationWait.cancelled && isPresentationCurrent(presentationWait.ticket) ? {
            label:presentationWait.label,cancel:()=>{
              invalidatePresentation();
              setPresentationWait(current=>current ? {...current,cancelled:true} : current);
              editor.current?.focus({preventScroll:true});
            },
          } : undefined}
          question={activeCommand} step={activeStep}
          waiting={foregroundWaiting} count={commandCount}
          background={backgroundHandoff}
          onStop={id=>{
            editor.current?.focus({preventScroll:true});
            return stopReply(id);
          }}
          onTasks={()=>openUtility({kind:"tasks"})}
          onBackground={key=>openUtility({kind:"background",task:key.slice(key.indexOf(":")+1),visit:++utilityVisit.current})} />
        <ComposerForm composer={composer} attachments={attachments} editor={editor} busy={busy}
          offlineBlocked={(!online && (drafts.length > 0 || modals.length > 0 ||
              !(backgroundBoardIntent(input) || taskBoardIntent(input) || executionIntent(input) || (!decisionPending && (historicalIntent(input) || workspaceIntent(input))))))}
          placeholder={activeTable() ? "筛选或询问这份表格…" : !utility && !focusedPreview && rootWorkspace ? "继续调整这项分析…" : "输入指令或提问…"}
          acceptsAppend={taskStructured?.acceptsAppend} submit={submit}>
          {(focus || panelFocus || ((taskWorkbench || taskStructured) && !rootWorkspace)) && (
            <div className="references">
              {taskStructured && !rootWorkspace && !focus && !panelFocus && (
                <Button variant="bare" type="button" className="reference" aria-label="退出当前分析"
                  onClick={() => { exitAnalysisView(); focusWorkspaceTask(null); }}>当前分析 · {taskStructured.title} ×</Button>
              )}
              {taskWorkbench && !rootWorkspace && !focus && !panelFocus && (
                <Button variant="bare" type="button" className="reference" aria-label="退出当前分析"
                  onClick={() => { exitAnalysisView(); focusWorkspaceTask(null); }}>当前分析 · {taskWorkbench.metric === "gni" ? "人均国民总收入" : "人均 GDP"} ×</Button>
              )}
              {focus && (
                <Button variant="bare"
                  className="reference"
                  type="button"
                  onClick={() => setFocus(null)}
                >
                  {focus} ×
                </Button>
              )}
              {panelFocus && (
                <Button variant="bare"
                  className="reference panel-focus"
                  type="button"
                  onClick={clearPanelFocus}
                  aria-label="移除界面焦点"
                >
                  界面：{panelFocus.label} ×
                </Button>
              )}
            </div>
          )}
        </ComposerForm>
        </div>
      </main>
      {settingsOpened && (
        <Suspense fallback={<div className="preferences-loading" />}>
          <Preferences
            open={panel === "设置"}
            {...preferences}
            connection={connection}
            retry={() => void connect(true)}
            onClose={backToChat}
          />
        </Suspense>
      )}
      {online && modals.length > 0 && mobileClient() && <div className="mobile-approval" role="status">此操作需要在电脑端确认。<Button onClick={closeModal}>知道了</Button></div>}
      {import.meta.env.MODE !== "android" && online && modals.length > 0 && !mobileClient() && (
        <ModalHost
          surface={modals[0]}
          busy={busy}
          pendingAction={pendingSurfaceAction?.id === modals[0].id ? pendingSurfaceAction.action : undefined}
          act={(action, extra) => act(modals[0], action, extra)}
          onClose={closeModal}
          error={surfaceError?.id === modals[0].id ? surfaceError.text : undefined}
        />
      )}
    </WorkspaceLayout>
    </WebLinkContext.Provider>
  );
}
