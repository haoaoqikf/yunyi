import type { ResourceReference } from "../contracts/resource";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { WorkspaceTask } from "../workspaceTask";
import { readExecutionLocation, rememberExecutionLocation } from "../workspaceStartup";
import type { HistoryPresentation } from "../WorkspaceHistory";
import { readAnchor, restoreReadingAnchor, type ReadingAnchor } from "./useWorkspaceSurfaces";
import type { WorkspaceState } from "./useWorkspaceState";

export function useWorkspaceNavigation(workspace: WorkspaceState) {
  const {
    session, analysis, contentHost, thread, layoutRoot, editor, followTail, restoreScroll, panel, setPanel,
    setSettingsOpened, setStandby, setStartupAttention, decisionPending, setTranscript, setRestoredExecution,
    utility, setUtility, utilityPosition, setShowUtilityResource, focusedPreview, workspaceTaskRevision,
    invalidateNavigation, analysisView, setAnalysisView, pausedScene, setPausedScene,
  } = workspace;
  const { data, online, modals, busy, setAnchor, pageEnd, page, keepHistory } = session;
  const { rootWorkspace, selectedWorkspace, workspaceTask, focusWorkspaceTask } = analysis;
  const { invalidatePresentation, openWeb } = contentHost;
  const settingsEntry = useRef<HTMLButtonElement>(null);
  const transcriptFromPreview = useRef(false);
  const discoveryEntry = useRef<HTMLButtonElement>(null);
  const discoveryReturn = useRef<string | undefined>(undefined);
  const beforeDiscoveries = useRef<typeof utility>(null);
  const discoveryPausedPreview = useRef(false);
  const utilityVisit = useRef(0);
  const hasUtility = Boolean(utility);
  const openWebLink = useCallback((url: string) => {
    // User-opened links from a utility have the same child-preview behavior
    // as its file and evidence buttons, so returning keeps that surface.
    if (hasUtility) setShowUtilityResource(true);
    openWeb(url);
  }, [hasUtility, openWeb]);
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

  function inspectDiscovery(item: string) {
    setUtility({ kind: "discovery", item });
  }

  function clearAnalysis() {
    exitAnalysisView();
    focusWorkspaceTask(null);
  }

  function openHistory(query: string, direct: boolean, presentation?: HistoryPresentation) {
    openUtility({ kind: "history", query, direct, presentation, visit: ++utilityVisit.current });
  }

  function openBackground(task?: string) {
    openUtility({ kind: "background", task, visit: ++utilityVisit.current });
  }

  function openUtilityResource(resource: ResourceReference) {
    setShowUtilityResource(true);
    contentHost.openResource(resource);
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
  function closeUtility() {
    invalidateNavigation();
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

  function startAnalysis(task: WorkspaceTask) {
    resetPausedScene();
    analysisOrigin.current = readAnchor(thread.current);
    contentHost.closeVisible?.();
    focusWorkspaceTask(task);
    setAnalysisView(true);
  }

  function revealAnalysis(kind: "analysis" | "structured", id: number) {
    setTranscript(false);
    if (pausedScene === "work" && workspaceTask?.kind === kind && workspaceTask.id === id) {
      resumeScene();
      return;
    }
    startAnalysis({ kind, id });
  }

  function resumeFromHistory(id: number, kind: WorkspaceTask["kind"] | "turn") {
    if (kind === "turn") openExecution(id);
    else {
      leaveUtilityForResult();
      revealAnalysis(kind, id);
    }
  }

  function showDelegation(id: number) {
    leaveUtilityForResult();
    if (analysisView) dismissWorkspaceForNavigation();
    setTranscript(true);
    requestAnimationFrame(() => {
      const row = document.getElementById(`delegation-${id}`);
      row?.scrollIntoView({ block: "center" });
      row?.focus({ preventScroll: true });
    });
  }

  function returnToComposer() {
    // Editing continues in the composer; keep the saved reading
    // position but don't restore focus to the reminder that opened it.
    if (utilityPosition.current) utilityPosition.current.trigger = undefined;
    editor.current?.focus({preventScroll:true});
    closeUtility();
  }

  function leaveDiscoveriesForDraft() {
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

  const discoveryItems = data.discovery?.items ?? [];
  const hadDiscoveryItems = useRef(false);
  useEffect(() => {
    if (utility?.kind !== "discoveries") { hadDiscoveryItems.current = false; return; }
    if (discoveryItems.length) hadDiscoveryItems.current = true;
    else if (hadDiscoveryItems.current && !busy) leaveDiscoveries();
  }, [utility, discoveryItems.length, busy]);

  return {
    settingsEntry, openSettings, backToChat, discoveryEntry, showDiscoveries, leaveDiscoveriesForDraft,
    openWebLink, openUtility, closeUtility, leaveUtilityForResult, jumpFromUtility, openUtilityResource,
    openBackground, openHistory, openExecution, showTranscript, locate, showDelegation, returnToComposer,
    inspectDiscovery, clearAnalysis, resumeFromHistory, revealAnalysis, startAnalysis, exitAnalysisView, resumeScene,
  };
}

export type WorkspaceNavigation = ReturnType<typeof useWorkspaceNavigation>;
