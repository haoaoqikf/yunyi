import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, errorText } from "../client";
import { readAnalysisView, saveAnalysisView } from "../workspaceTask";
import { requiresDecision } from "../surfaceState";
import { forgetExecutionLocation, initialWorkspace, readExecutionLocation, readPrimaryDocument, rememberExecutionLocation, rememberPrimaryDocument } from "../workspaceStartup";
import type { HistoryPresentation } from "../WorkspaceHistory";
import type { WorkScene } from "../WorkspaceExecution";
import { useWorkspaceSurfaces, type ReadingAnchor } from "./useWorkspaceSurfaces";
import { useConversationSession } from "../conversation/useConversationSession";
import { useAnalysisWorkspace } from "./useAnalysisWorkspace";
import { useReadingPosition } from "../conversation/useReadingPosition";
import type { MessageComposer } from "../composer/useMessageComposer";

type UtilityView =
  | { kind: "history"; query: string; direct: boolean; presentation?: HistoryPresentation; visit: number }
  | { kind: "tasks" }
  | { kind: "execution"; question: number }
  | { kind: "discoveries" }
  | { kind: "discovery"; item: string }
  | { kind: "background"; task?: string; visit: number };

export function useWorkspaceState(draft: MessageComposer) {
  const { editor, latestSubmission, setNotice, setFocus, composer: { input } } = draft;
  const [panel, setPanel] = useState("对话");
  const [settingsOpened, setSettingsOpened] = useState(false);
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
  const [transcript, setTranscript] = useState(false);
  const [utility, setUtility] = useState<UtilityView | null>(null);
  const utilityPosition = useRef<{ anchor: ReadingAnchor | null; top: number; trigger?: HTMLElement; returnToDiscoveryEntry?: boolean } | null>(null);
  const restoreScroll = useRef<ReadingAnchor | null>(null);
  const followTail = useRef(true);
  const [analysisView, setAnalysisViewState] = useState(readAnalysisView);
  const setAnalysisView = useCallback((visible: boolean) => {
    saveAnalysisView(visible);
    setAnalysisViewState(visible);
  }, []);
  const contentHost = useWorkspaceSurfaces({
    root: layoutRoot, thread, editor, restoreScroll, chatVisible: panel === "对话",
  });
  const [showUtilityResource, setShowUtilityResource] = useState(false);
  const focusedPreview = Boolean(contentHost.session && (!utility || showUtilityResource));
  const { invalidatePresentation, isPresentationCurrent } = contentHost;
  const openReminder = useCallback((item: string | null) => {
    utilityPosition.current = null;
    setUtility(null);
    setAnalysisView(false);
    setStandby(false);
    restoreScroll.current = null;
    setPanel("对话");
    setTranscript(true);
    setFocus(item);
  }, [restoreScroll, setAnalysisView, setFocus]);
  const session = useConversationSession({
    thread, editor, followTail, restoreScroll, latestSubmission, invalidatePresentation, setNotice, setStandby, openReminder,
  });

  const { data, stream, loaded, online, refresh, modals, anchor } = session;
  const decisionPending = modals.length > 0 || (data.surfaces ?? []).some(requiresDecision);
  const startupCanPresent = useRef(false);
  useLayoutEffect(() => { startupCanPresent.current = online && !decisionPending && panel === "对话" && !utility; }, [online, decisionPending, panel, utility]);
  const workspaceTaskRevision = useRef(0);
  const [pausedScene, setPausedScene] = useState<"work" | "preview" | null>(null);
  function invalidateNavigation() {
    setStartupAttention(undefined);
    workspaceTaskRevision.current++;
    invalidatePresentation();
  }

  const analysis = useAnalysisWorkspace({
    data, loaded, online, analysisView, workspaceTaskRevision, invalidateNavigation, setNotice, refresh,
    openResource: contentHost.openResource,
  });
  const { selectedWorkspace, workspaceTask, missingWorkspace, workspaceProgress } = analysis;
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

  const showWorkspaceProgress = panel === "对话" && loaded && online && !decisionPending
    && anchor === null && !data.newer && !focusedPreview && workspaceProgress.length > 0;
  const followOutput = useReadingPosition({
    thread, followTail, restoreScroll, messages: data.messages, anchor, panel, focusedPreview, analysisView, utility, transcript,
  });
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
  const workspacePending = analysisView && Boolean(workspaceTask) && !selectedWorkspace && loaded
    && (workspaceTask?.kind !== missingWorkspace?.kind || workspaceTask?.id !== missingWorkspace?.id);

  return {
    session, analysis, contentHost, thread, mainContent, layoutRoot, editor, followTail, restoreScroll, followOutput,
    panel, setPanel, settingsOpened, setSettingsOpened, standby, setStandby, startupResolved, startupDecision,
    setStartupAttention, decisionPending, transcript, setTranscript, restoredExecution, setRestoredExecution,
    utility, setUtility, utilityPosition, showUtilityResource, setShowUtilityResource, focusedPreview, executionRevision,
    workspacePending, showWorkspaceProgress, workspaceTaskRevision, invalidateNavigation,
    analysisView, setAnalysisView, pausedScene, setPausedScene,
  };
}

export type WorkspaceState = ReturnType<typeof useWorkspaceState>;
