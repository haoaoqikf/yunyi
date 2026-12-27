import { AcpButtons, executorLabel, useAcpStatus } from "./AcpTaskControls";
import type { AcpExecutor } from "./client";
import { figureAndSource, possibleFigureLayout } from "./figureLayoutIntent";
import { possibleChartStyle } from "./chartStyleIntent";
import { readParallelChildren, saveParallelChildren, type ParallelChild, type SubmissionReceipt } from "./parallelSubmission";
import { canFilterQuarters, linkedPeriods, linkedRangeCommand, quarterRangeCommand, referencesSelectedPeriod, type PeriodView } from "./panel/sharedPeriod";
import { decidePresentation, foregroundQuestion, latestQuestion, newerSharedQuestion, projectWorkspace, readingMessages, sameWorkspaceScope, type SubmittedIntent } from "./intentPresentation";
import { CommandStatus, presentableReply } from "./CommandStatus";
import { Discovery, DiscoveryDetail, DiscoveryEmpty } from "./Discovery";
import { matchingResearch, readResearchDraft, researchDraft, saveResearchDraft } from "./discoveryDraft";
import { DiscoveryNotice } from "./DiscoveryNotice";
import { useDiscoveryNotice } from "./useDiscoveryNotice";
import { WorkspaceReveal } from "./design-system/SurfaceMotion";
import { useThreadResize } from "./threadResize";
import { useFloatingEntry } from "./floatingEntry";
import { Disclosure } from "./design-system/components/Disclosure";
import { WebLink, WebLinkContext } from "./webLink";
import { boundedShare, contentCommand, contextualSources, contextualTarget, externalContentCommand, isLayoutEdit, layoutCommand, needsLayoutPlanner, opensChart, type ContentTarget, type LayoutEdit, type Placement, type TargetRequest } from "./contentNavigation";
import type { ReactNode } from "react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { invoke, listen, browserClient, logoutBrowser, mobileClient } from "./clientHost";
import { isTauri } from "@tauri-apps/api/core";
import { composerLimits } from "virtual:yunyi-protocol";
import {
  call,
  errorText,
  openExternal,
  validEnvelope,
  type ChatSendResult,
  type DiscoveryItem,
  type TimelineData,
  type SettingsData,
  type Task,
  type ChatMessage,
  type ReplySnapshot,
  type Activity,
  type ResourceReference,
  type Surface,
  type PanelFocus,
  type Panel,
} from "./client";
import { readAnalysisView, readWorkspaceTask, saveAnalysisView, saveWorkspaceTask, readWorkspaceSources, saveWorkspaceSources, workspaceTaskKey, type WorkspaceProgress, type WorkspaceTask } from "./workspaceTask";
import { CopyContextMenu, MessageCopy } from "./ClipboardActions";
import { SurfaceSlot } from "./SurfaceHost";
import { toolLabel } from "./runLabels";
import { MobileSetup } from "./MobileSetup";
import { ModalHost } from "./ModalHost";
import { panelCommand } from "./panel/command";
import { PanelFocusContext } from "./panel/focus";
import { indexSurfaces, mergeSnapshot, mergeSurface, retainHistorySurfaces, requiresDecision } from "./surfaceState";
import { readCachedSettings, saveCachedSettings } from "./settingsCache";
import { readAppearance, saveAppearance, syncNativeTitlebar, type Appearance } from "./appearance";
import { BrandMark } from "./design-system/icons/BrandMark";
import {
  MessageContent,
  ReplyStream,
  useReplyReady,
  withPendingReplies,
} from "./StreamingReply";
import { MessageResources, ActiveResourcePreview } from "./Resources";
import { resourceKey } from "./resource";
import { PanelExpandContext } from "./panel/expand";
import type { WorkbenchPatch, WorkbenchSnapshot } from "./DataWorkbench";
import { WorkspaceObjective, WorkspaceRoot, type RootWorkspace } from "./WorkspaceRoot";
import type { EvidenceLocation, StructuredSnapshot } from "./StructuredWorkspace";
import { jumpToPdfPage, readViewState } from "./viewState";
import { referencesOpenTable, tableIntent, tableMonthIntent, workspaceIntent } from "./workspaceIntent";
import { forgetExecutionLocation, initialWorkspace, readExecutionLocation, readPrimaryDocument, rememberExecutionLocation, rememberPrimaryDocument } from "./workspaceStartup";
import { historicalIntent, WorkspaceHistory, type HistoryPresentation } from "./WorkspaceHistory";
import { QuestionPreview, useHistoryQuestionBodies } from "./historyQuestionBodies";
import { executionIntent, WorkspaceExecution, type WorkScene } from "./WorkspaceExecution";
import { taskBoardIntent, WorkspaceTasks } from "./WorkspaceTasks";
import { backgroundBoardIntent, WorkspaceBackground } from "./WorkspaceBackground";
import { WorkspaceLayout, WorkspaceProgressSummary, WorkspaceSurfaces, readAnchor, restoreReadingAnchor, useWorkspaceSurfaces, type ReadingAnchor } from "./WorkspaceSurfaces";
import { Button } from "./design-system/components/Button";
import type { ResultArrangement } from "./design-system/components/ResultBlocks";
import { IconButton } from "./design-system/components/IconButton";
import { Textarea } from "./design-system/components/Textarea";
import { Icon } from "./design-system/icons/Icon";
import { readAttachmentReminders, resolveAttachmentReminders, writeAttachmentReminders } from "./composerAttachmentDraft";
const clock = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
function localTime(utc: string) {
  const date = new Date(utc.includes("T") ? utc : utc.replace(" ", "T") + "Z");
  return Number.isNaN(date.getTime()) ? utc : clock.format(date);
}
const Preferences = lazy(() => import("./Preferences"));

function WorkDirectory({
  task,
  run,
}: {
  task: Task;
  run: (fn: () => Promise<unknown>) => void;
}) {
  const [dir, setDir] = useState(task.directory);
  const [override, setOverride] = useState<AcpExecutor | "">("");
  const controller = useAcpStatus(task.state !== "完成" && task.state !== "执行中");
  const {status,pending,notice,act} = controller;
  const executor = override || task.executor || "";
  const agent = status?.agents.find(row=>row.id === executor);
  const canStart = agent && agent.state !== "missing" && agent.state !== "login_required" && !pending;
  if (task.state === "完成") return null;
  return (
    <div className="task" id={`delegation-${task.id}`} tabIndex={-1}>
      <strong>{task.goal}</strong> · {task.state}{executor && <> · {executorLabel(executor)}</>}
      {task.state === "执行中" ? (
        <Button variant="bare" onClick={() => run(() => call("task.cancel", { id: task.id }))}>
          取消委托
        </Button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (executor && canStart) run(() => call("task.confirm", { id: task.id, directory: dir, executor }));
          }}
        >
          <label>
            本次执行器
            <select value={executor} onChange={e=>setOverride(e.target.value as AcpExecutor | "")} disabled={Boolean(pending)}>
              <option value="" disabled>选择执行器</option>
              <option value="claude">Claude Code</option>
              <option value="codex">Codex</option>
            </select>
          </label>
          {executor && <>
            <AcpButtons controller={controller} executor={executor} />
            {status && status.default !== executor && <Button type="button" variant="quiet" disabled={Boolean(pending)}
              onClick={()=>void act("acp.default",executor)}>设为默认执行器</Button>}
          </>}
          {(notice || pending) && <p role="status">{pending ?? notice}</p>}
          <label>
            工作目录
            <input
              required
              value={dir}
              onChange={(e) => setDir(e.target.value)}
            />
          </label>
          <Button variant="bare" disabled={!canStart}>确认目录并执行</Button>
        </form>
      )}
    </div>
  );
}

const empty: TimelineData = {
  messages: [],
  memories: [],
  items: [],
  tasks: [],
};

interface ComposerDraft {
  kind: "image" | "analysis";
  size: number;
  name: string;
  media_type: string;
  content_base64: string;
  preview: string;
}

const mib = 1024 * 1024;
const encoder = new TextEncoder();
const draftKey = "yunyi:composer-draft";

function readDraft(file: File, kind: ComposerDraft["kind"]): Promise<ComposerDraft> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取附件失败。"));
    reader.onload = () => {
      const value = String(reader.result ?? "");
      const comma = value.indexOf(",");
      if (comma < 0) {
        reject(new Error("读取附件失败。"));
        return;
      }
      resolve({
        kind,
        size: file.size,
        name: file.name || "截图.png",
        media_type: file.type || "image/png",
        content_base64: value.slice(comma + 1),
        preview: kind === "image" ? value : "",
      });
    };
    reader.readAsDataURL(file);
  });
}
const ignoreGrowth = () => {};
const firstSampleLabels: Record<string, string> = {
  待采样: "等待首次采样",
  运行中: "正在首次采样",
  完成: "首次采样成功",
  失败: "首次采样失败",
  超时: "首次采样超时",
  未执行: "首次采样未执行",
  已停止: "首次采样已停止",
  中断: "首次采样中断",
};

export default function App() {
  const latestSubmission = useRef(0);
  const [inFlight, setInFlight] = useState(0);
  const [presentationWait, setPresentationWait] = useState<{ticket:number; label:string; cancelled?:boolean}>();
  const [retainUntilResult, setRetainUntilResult] = useState<{ticket:number; submission:number}>();
  const suppressedReplies = useRef(new Set<number>());
  const sendingQuestion = inFlight > 0;
  const [data, setData] = useState(empty);
  const historicalQuestions = useHistoryQuestionBodies();
  const [stream] = useState(() => new ReplyStream());
  const [settings, setSettings] = useState<SettingsData | null>(
    readCachedSettings,
  );
  const [settingsReadFailed, setSettingsReadFailed] = useState(false);
  const settingsRequest = useRef(0);
  const [panel, setPanel] = useState("对话");
  const [settingsOpened, setSettingsOpened] = useState(false);
  const [appearance, setAppearance] = useState(readAppearance);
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
  const [input, setInput] = useState(() => {
    try { return sessionStorage.getItem(draftKey) ?? ""; }
    catch { return ""; }
  });
  const discoveryDraft = useRef<ReturnType<typeof researchDraft>>(null);
  const recoveredResearch = useRef(false);
  if (!recoveredResearch.current) {
    recoveredResearch.current = true;
    try { discoveryDraft.current = readResearchDraft(sessionStorage, input); } catch { /* unavailable */ }
  }
  const inputTooLarge = useMemo(() => input.length > composerLimits.inputBytes / 3
    && encoder.encode(input).byteLength > composerLimits.inputBytes, [input]);
  const [draftNotSaved, setDraftNotSaved] = useState(false);
  useEffect(() => {
    discoveryDraft.current = matchingResearch(discoveryDraft.current, input);
    try {
      saveResearchDraft(sessionStorage, discoveryDraft.current);
      if (input) sessionStorage.setItem(draftKey, input);
      else sessionStorage.removeItem(draftKey);
      setDraftNotSaved(false);
    } catch {
      // Avoid restoring a previous shorter version as if it were the whole draft.
      try { sessionStorage.removeItem(draftKey); saveResearchDraft(sessionStorage, null); } catch { /* storage unavailable */ }
      setDraftNotSaved(Boolean(input));
    }
  }, [input]);
  const [drafts, renderDrafts] = useState<ComposerDraft[]>([]);
  const [missingDrafts, renderMissingDrafts] = useState(() => {
    try { return readAttachmentReminders(sessionStorage); } catch { return []; }
  });
  const currentDrafts = useRef(drafts);
  const currentMissingDrafts = useRef(missingDrafts);
  function setDrafts(update: ComposerDraft[] | ((current: ComposerDraft[]) => ComposerDraft[])) {
    currentDrafts.current = typeof update === "function" ? update(currentDrafts.current) : update;
    renderDrafts(currentDrafts.current);
  }
  function setMissingDrafts(update: (current: typeof missingDrafts) => typeof missingDrafts) {
    currentMissingDrafts.current = update(currentMissingDrafts.current);
    renderMissingDrafts(currentMissingDrafts.current);
  }
  const [filesReading, setFilesReading] = useState(false);
  const fileReadInProgress = useRef(false);
  const pendingFileBatches = useRef<{ files: File[]; workspaceImage: boolean }[]>([]);
  useLayoutEffect(() => {
    try { writeAttachmentReminders(sessionStorage, [...drafts, ...missingDrafts]); }
    catch { /* inaccessible session storage is not a composition failure */ }
  }, [drafts, missingDrafts]);
  const composerRevision = useRef(0);
  const filePicker = useRef<HTMLInputElement>(null);
  const [pickerStatus, setPickerStatus] = useState("");
  useEffect(() => {
    const picker = filePicker.current;
    const cancel = () => setPickerStatus("");
    picker?.addEventListener("cancel", cancel);
    return () => picker?.removeEventListener("cancel", cancel);
  }, []);

  function openAttachmentPicker() {
    const picker = filePicker.current;
    if (!picker) return;
    // 在本次点击的用户激活期内同步打开，不能等待核心连接或其他异步操作。
    setPickerStatus("正在打开文件选择窗口…");
    try {
      if (picker.showPicker) picker.showPicker();
      else picker.click();
    } catch {
      setPickerStatus("无法打开文件选择窗口。请重试，或直接粘贴图片或文件。");
    }
  }

  const [notice, setNotice] = useState("");
  const [parallelChildren, setParallelChildren] = useState(readParallelChildren);
  const pendingParallel = useRef(parallelChildren);
  const parallelOperations = useRef(new Set<string>());
  const [surfaceError, setSurfaceError] = useState<{ id: string; text: string } | null>(null);
  const [connection, setConnection] = useState<
    "starting" | "ready" | "offline"
  >("starting");
  const online = connection === "ready";
  const [loaded, setLoaded] = useState(false);
  const [startupResolved, setStartupResolved] = useState(false);
  const [standby, setStandby] = useState(false);
  const [startupAttention, setStartupAttention] = useState<string>();
  const [initialDocument] = useState(readPrimaryDocument);
  const [initialExecution] = useState(readExecutionLocation);
  const startupExecutionProbe = useRef(false);
  const [restoredExecution, setRestoredExecution] = useState<WorkScene>();
  const authority = useRef(false);
  const preview = useRef(false);
  const connectSequence = useRef(0);
  const [busy, setBusy] = useState(false);
  const [pendingSurfaceAction, setPendingSurfaceAction] = useState<{id: string; action: string} | null>(null);
  const activeAction = useRef(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [anchor, setAnchor] = useState<number | null>(null);
  const positionedAnchor = useRef<number | null>(null);
  // 弹窗队列：只在本次运行中由新出现的实例填充，重开应用不会自动弹窗。
  const [modals, setModals] = useState<Surface[]>([]);
  const dismissed = useRef(new Set<string>());
  const modalVersions = useRef(new Map<string, Pick<Surface, "revision" | "phase">>());
  const startupModalVersions = useRef(new Map<string, number>());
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
  const presentedCanvases = useRef(new WeakSet<Element>());
  const conversationEntry = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const decisionPending = modals.length > 0 || (data.surfaces ?? []).some(requiresDecision);
  const startupCanPresent = useRef(false);
  useLayoutEffect(() => { startupCanPresent.current = online && !decisionPending && panel === "对话" && !utility; }, [online, decisionPending, panel, utility]);
  const [arrangements, setArrangements] = useState<ReadonlyMap<string, ResultArrangement>>(new Map());
  const [analysisView, setAnalysisViewState] = useState(readAnalysisView);
  function setAnalysisView(visible: boolean) {
    saveAnalysisView(visible);
    setAnalysisViewState(visible);
  }
  const [workspaceTask, setWorkspaceTask] = useState<WorkspaceTask | null>(readWorkspaceTask);
  const contentHost = useWorkspaceSurfaces({
    root: layoutRoot, thread, editor, restoreScroll, chatVisible: panel === "对话",
  });
  const [showUtilityResource, setShowUtilityResource] = useState(false);
  const [contentChoices,setContentChoices] = useState<{text:string;kind:string;placement:Placement;
    items:{target:ContentTarget;label:string;source:number}[]} | null>(null);
  const [sceneWidth,setSceneWidth] = useState(1400);
  const [sceneHeight,setSceneHeight] = useState(800);
  const [visiblePane,setVisiblePane] = useState<"content"|"preview">("preview");
  const switchOrigin = useRef<{analysis:boolean; preview:boolean; utility:typeof utility} | undefined>(undefined);
  const sceneGrid = useRef<HTMLDivElement>(null);
  const sceneDivider = useRef<HTMLDivElement>(null);
  const scenePanes = useRef<HTMLElement>(null);
  const resizingFocus = useRef<HTMLElement | null>(null);
  const [dragShare,setDragShare] = useState<number>();
  const drag = useRef<{id:number;share:number} | undefined>(undefined);
  useLayoutEffect(() => {
    const el = sceneGrid.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const focused = document.activeElement;
      resizingFocus.current = focused instanceof HTMLElement &&
        (focused === sceneDivider.current || scenePanes.current?.contains(focused)) ? focused : null;
      setSceneWidth(Math.round(entry.contentRect.width));
      setSceneHeight(Math.round(entry.contentRect.height));
    });
    observer.observe(el);
    return () => observer.disconnect();
  },[]);
  const focusedPreview = Boolean(contentHost.session && (!utility || showUtilityResource));
  const { invalidatePresentation, isPresentationCurrent, presentPanel, openWeb } = contentHost;
  const hasUtility = Boolean(utility);
  const openWebLink = useCallback((url: string) => {
    // User-opened links from a utility have the same child-preview behavior
    // as its file and evidence buttons, so returning keeps that surface.
    if (hasUtility) setShowUtilityResource(true);
    openWeb(url);
  }, [hasUtility, openWeb]);
  const workspaceTaskRevision = useRef(0);
  function focusWorkspaceTask(task: WorkspaceTask | null) {
    workspaceTaskRevision.current++;
    if (task) rememberExecutionLocation();
    saveWorkspaceTask(task);
    setWorkspaceTask(task);
  }
  const [sourceScenes, setSourceScenes] = useState(readWorkspaceSources);
  const [recoveredWorkbench, setRecoveredWorkbench] = useState<WorkbenchSnapshot>();
  const [recoveredStructured, setRecoveredStructured] = useState<StructuredSnapshot>();
  const [missingWorkspace, setMissingWorkspace] = useState<WorkspaceTask>();
  const [evidenceByTask, setEvidenceByTask] = useState<Record<string, string>>({});
  const [pausedScene, setPausedScene] = useState<"work" | "preview" | null>(null);
  const findWorkbench = (id: number) => data.workbenches?.find(bench => bench.id === id)
    ?? (recoveredWorkbench?.id === id ? recoveredWorkbench : undefined);
  const findStructured = (id: number) => data.structuredAnalyses?.find(item => item.id === id)
    ?? (recoveredStructured?.id === id ? recoveredStructured : undefined);
  const taskWorkbench = workspaceTask?.kind === "analysis" ? findWorkbench(workspaceTask.id) : undefined;
  const taskStructured = workspaceTask?.kind === "structured" ? findStructured(workspaceTask.id) : undefined;
  const evidenceVersion = taskStructured?.domain === "csv" ? taskStructured.version : undefined;
  const evidenceKey = taskStructured ? `${taskStructured.id}/${evidenceVersion ?? "current"}` : "";
  const evidenceRow = evidenceByTask[evidenceKey];
  useEffect(() => {
    if (!loaded || !online || workspaceTask?.kind !== "analysis" || taskWorkbench) return;
    let active = true;
    void call<WorkbenchSnapshot>("workbench.get", { id: workspaceTask.id })
      .then(snapshot => { if (active) setRecoveredWorkbench(snapshot); })
      .catch(() => { if (active) setMissingWorkspace(workspaceTask); });
    return () => { active = false; };
  }, [loaded, online, workspaceTask, taskWorkbench]);
  useEffect(() => {
    if (!loaded || !online || workspaceTask?.kind !== "structured"
        || data.structuredAnalyses?.some(snapshot => snapshot.id === workspaceTask.id)) return;
    let active = true;
    void call<{ structuredAnalyses: StructuredSnapshot[] }>("structured.get", { id: workspaceTask.id })
      .then(result => {
        if (active && result.structuredAnalyses[0]) setRecoveredStructured(result.structuredAnalyses[0]);
        else if (active) setMissingWorkspace(workspaceTask);
      })
      .catch(() => { if (active) setMissingWorkspace(workspaceTask); });
    return () => { active = false; };
  }, [loaded, online, workspaceTask, data.structuredAnalyses]);
  const selectedWorkspace: RootWorkspace | null = taskWorkbench ? { kind: "analysis", snapshot: taskWorkbench }
    : taskStructured ? { kind: "structured", snapshot: taskStructured } : null;
  const rootWorkspace = analysisView ? selectedWorkspace : null;
  const rawVisible = Boolean(workspaceTask && sourceScenes.includes(workspaceTaskKey(workspaceTask)));
  const visibleWorkspace = useRef<ChatSendResult["workspace_scope"]>(undefined);
  useLayoutEffect(() => {
    visibleWorkspace.current = rootWorkspace && !utility && !focusedPreview && !transcript && !decisionPending
      && panel === "对话" ? {kind:rootWorkspace.kind, id:rootWorkspace.snapshot.id, version:rootWorkspace.snapshot.version}
      : undefined;
  }, [rootWorkspace, utility, focusedPreview, transcript, decisionPending, panel]);

  useEffect(() => { saveWorkspaceSources(sourceScenes); }, [sourceScenes]);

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
  function setTaskSourceVisible(visible: boolean, row?: string) {
    if (!rootWorkspace || !workspaceTask) return;
    invalidateNavigation();
    const key = workspaceTaskKey(workspaceTask);
    setSourceScenes(current => {
      if (current.includes(key) === visible) return current;
      const other = current.filter(item => item !== key);
      return visible ? [...other, key].slice(-24) : other;
    });
    if (evidenceKey && row && rootWorkspace.kind === "structured" && visible) {
      setEvidenceByTask(current => Object.fromEntries([...Object.entries(current).filter(([key]) => key !== evidenceKey),
        [evidenceKey, row]].slice(-24)));
    }
  }
  function arrangeResults(arrangement: ResultArrangement) {
    if (!rootWorkspace) return;
    invalidateNavigation();
    const key = workspaceTaskKey({ kind: rootWorkspace.kind, id: rootWorkspace.snapshot.id });
    setArrangements(old => old.get(key) === arrangement ? old : new Map(
      [...Array.from(old).filter(([id]) => id !== key), [key, arrangement] as const].slice(-24),
    ));
    if (rootWorkspace.kind === "analysis") setTaskSourceVisible(true);
  }
  function inspectRaw() {
    if (rootWorkspace?.kind === "analysis") setTaskSourceVisible(!rawVisible);
  }
  function inspectEvidence(key?: string) {
    if (rootWorkspace?.kind === "structured") setTaskSourceVisible(Boolean(key) || !rawVisible, key);
  }
  function openEvidenceResource(entry: EvidenceLocation) {
    if (!entry.resource) return;
    if (entry.page != null) jumpToPdfPage(entry.resource, entry.page);
    contentHost.openResource(entry.resource);
  }
  async function structuredAction(action: string, payload: Record<string, string>) {
    if (!online || rootWorkspace?.kind !== "structured") return;
    const { id, version } = rootWorkspace.snapshot;
    try {
      await call("structured.action", { id, version, action, payload });
      await refresh();
    } catch (error) {
      setNotice(errorText(error));
      void refresh();
    }
  }
  // Multiple running jobs get a compact summary; their full input stays in the task board/history.
  const workspaceProgress: WorkspaceProgress[] = [
    ...(taskStructured?.status === "loading" ? [{
      key: workspaceTaskKey({ kind: "structured", id: taskStructured.id }), version: taskStructured.version, title: taskStructured.title, detail: `第 ${taskStructured.version} 版 · 正在核对材料`,
    }] : []),
    ...(taskWorkbench?.phase === "loading" ? [{
      key: workspaceTaskKey({ kind: "analysis", id: taskWorkbench.id }), version: taskWorkbench.version, title: "数据分析",
      detail: `已取回 ${Object.keys(taskWorkbench.series).length} / ${taskWorkbench.countries.length} 个序列`,
    }] : []),
  ];
  const showWorkspaceProgress = panel === "对话" && loaded && online && !decisionPending
    && anchor === null && !data.newer && !focusedPreview && workspaceProgress.length > 0;

  const rememberModal = useCallback((surface: Surface) => {
    if (surface.container !== "modal" || surface.kind === "run") return false;
    const previous = modalVersions.current.get(surface.id);
    if (previous && (previous.revision > surface.revision
        || (previous.revision === surface.revision && previous.phase === "settled" && surface.phase === "pending"))) return false;
    modalVersions.current.set(surface.id, { revision: surface.revision, phase: surface.phase });
    return true;
  }, []);
  const enqueue = useCallback((surface: Surface) => {
    if (!rememberModal(surface)) return;
    const pending = surface.phase === "pending" && surface.actions.length > 0;
    if (pending && !dismissed.current.has(surface.id)) invalidatePresentation();
    setModals(current => {
      if (!pending) return current.some(item => item.id === surface.id)
        ? current.filter(item => item.id !== surface.id) : current;
      if (dismissed.current.has(surface.id)) return current;
      return current.some(item => item.id === surface.id)
        ? current.map(item => item.id === surface.id ? surface : item) : [...current, surface];
    });
  }, [invalidatePresentation, rememberModal]);

  const sequence = useRef(0);
  const latestObservedQuestion = useRef<number | undefined>(undefined);
  const pageEnd = useRef<number | null>(null);
  const windowStart = useRef(0);
  const retrying = useRef(new Set<number>());
  const [pendingRetries, setPendingRetries] = useState<ReadonlySet<number>>(() => new Set());
  const [flowRetries, setFlowRetries] = useState<ReadonlySet<number>>(new Set());
  const keepHistory = useRef(false);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    const seen = stream.revision;
    const value = await call<TimelineData>("timeline", { at: pageEnd.current, compact: true });
    const updated = new Map<number, ChatMessage>();
    if (keepHistory.current) {
      const start = value.messages[0]?.id ?? 0;
      // 最新页之外仍可有正在重试的原提问；各自读对应页，不能覆盖别的流。
      const olderPages = await Promise.all(Array.from(retrying.current)
        .filter(question => question < start)
        .map(async question => ({ question, page: await call<TimelineData>("timeline", { at: question, compact: true }) })));
      for (const { question, page } of olderPages) {
        const message = page.messages.find(m => m.id === question);
        if (message) updated.set(question, message);
        const frame = page.streams?.find(item => item.question === question);
        if (frame) value.streams = [...(value.streams ?? []), frame];
      }
    }
    if (id !== sequence.current) return;
    if (pageEnd.current === null) {
      const latest = latestQuestion(value.messages, 0, false)?.id ?? 0;
      // Another client can submit while this one is on the empty/idle surface.
      // Reveal the new answer without clearing its draft or changing an open
      // utility, preview, historical anchor or explicitly selected task.
      if (latestObservedQuestion.current !== undefined && latest > latestObservedQuestion.current)
        setStandby(false);
      latestObservedQuestion.current = Math.max(latestObservedQuestion.current ?? 0, latest);
    }
    if (preview.current && !followTail.current)
      restoreScroll.current =
        readAnchor(thread.current) ?? restoreScroll.current;
    preview.current = false;
    if (!authority.current) {
      for (const surface of value.surfaces ?? []) {
        if (surface.container === "modal" && surface.phase === "pending")
          startupModalVersions.current.set(surface.id, Math.max(surface.revision, startupModalVersions.current.get(surface.id) ?? -1));
      }
    }
    authority.current = true;
    setLoaded(true);
    windowStart.current = value.messages[0]?.id ?? 0;
    stream.reconcile(
      updated.size ? { ...value, messages: [...updated.values(), ...value.messages] } : value,
      seen,
    );
    setData((current) => {
      // 整页读取决定实例集合，同 id 取版本较高的内容，避免乱序事件把新状态盖回旧值。
      const merged = {
        ...value,
        surfaces: mergeSnapshot(current.surfaces ?? [], value.surfaces ?? []),
      };
      const first = merged.messages[0];
      // 刷新覆盖最新窗口中的状态，仅保留与该窗口相接的已加载历史。
      if (!keepHistory.current || !first) return merged;
      const overlap = current.messages.findIndex(
        (message) => message.id === first.id,
      );
      if (overlap < 0) return merged;
      const history = current.messages.slice(0, overlap);
      return {
        ...merged,
        surfaces: retainHistorySurfaces(
          current.surfaces ?? [], value.surfaces ?? [], new Set(history.map((m) => m.id)),
        ),
        older: current.older,
        messages: [
          ...history.map(m => updated.get(m.id) ?? m),
          ...merged.messages,
        ],
      };
    });
    for (const surface of value.surfaces ?? []) {
      if (surface.phase === "settled") enqueue(surface);
      else if (rememberModal(surface)) setModals(current => current.some(item => item.id === surface.id && item.revision < surface.revision)
        ? current.map(item => item.id === surface.id ? surface : item) : current);
    }
    return value;
  }, [enqueue, rememberModal, stream]);
  const readSettings = useCallback(async () => {
    const request = ++settingsRequest.current;
    setSettingsReadFailed(false);
    try {
      const value = await call<SettingsData>("settings");
      if (request !== settingsRequest.current) return;
      saveCachedSettings(value);
      setSettings(value);
    } catch (error) {
      if (request === settingsRequest.current) setSettingsReadFailed(true);
      throw error;
    }
  }, []);
  const connect = useCallback(
    async (restart = false) => {
      const attempt = ++connectSequence.current;
      setConnection("starting");
      setNotice("");
      try {
        if (restart) stream.reset();
        await invoke("reconnect", { restart });
        await call("status");
        if (attempt !== connectSequence.current) return;
        setConnection("ready");
        await refresh();
      } catch (e) {
        if (attempt !== connectSequence.current) return;
        setConnection("offline");
        setNotice(errorText(e));
      }
    },
    [refresh, stream],
  );
  useEffect(() => {
    if (panel === "设置" && online)
      void readSettings().catch(() => {});
  }, [online, panel, readSettings]);
  useEffect(() => {
    let active = true;
    let redraw: ReturnType<typeof setTimeout> | undefined;
    void invoke<ChatMessage[] | null>("startup_snapshot")
      .then((messages) => {
        if (
          active &&
          !authority.current &&
          Array.isArray(messages) &&
          messages.length &&
          validEnvelope({
            version: 1,
            kind: "response",
            id: "startup",
            result: { messages },
          })
        ) {
          preview.current = true;
          setData({ ...empty, messages });
        }
      })
      .catch(() => {});
    const subs = [
      listen<{ name: string; data: { text?: string } | ReplySnapshot }>(
        "core-event",
        (e) => {
          if (!active || !validEnvelope(e.payload)) return;
          if (e.payload.name === "chat.stream")
            stream.receive(e.payload.data as ReplySnapshot);
          else if (e.payload.name === "surface.updated") {
            // 只更新已知实例：集合仍以整页读取为准。
            const next = (e.payload.data as { surface: Surface }).surface;
            setData((current) => ({
              ...current,
              surfaces: mergeSurface(current.surfaces ?? [], next),
            }));
            const seenAtStartup = startupModalVersions.current.get(next.id) ?? -1;
            if (next.container === "modal" && next.phase === "pending"
                && (!authority.current || next.revision <= seenAtStartup)) {
              // Persisted confirmations on cold start are reminders. Live requests still open normally.
              startupModalVersions.current.set(next.id, Math.max(next.revision, seenAtStartup));
              rememberModal(next);
              if (!authority.current && redraw === undefined) redraw = setTimeout(() => {
                redraw = undefined;
                void refresh().catch(e => setNotice(errorText(e)));
              }, 80);
            } else enqueue(next);
          } else if (e.payload.name === "notice" && "text" in e.payload.data)
            setNotice(e.payload.data.text || "");
          else if (
            e.payload.name !== "ready" &&
            (e.payload.name !== "agent.activity" || (e.payload.data as Activity).seq === 1) &&
            redraw === undefined
          ) {
            redraw = setTimeout(() => {
              redraw = undefined;
              void refresh().catch((e) => setNotice(errorText(e)));
            }, 80);
          }
        },
      ),
      listen("core-offline", () => {
        if (active) {
          invalidatePresentation();
          connectSequence.current++;
          stream.reset();
          setConnection("offline");
          setNotice(mobileClient() ? "与电脑的局域网连接已断开。" : browserClient() ? "网页连接已断开。若服务重启，请从云仪桌面重新打开网页端。" : "本地核心已断开。");
        }
      }),
      listen("core-online", () => {
        if (active) {
          connectSequence.current++;
          setConnection("ready");
          setNotice("");
          void refresh().catch(e => setNotice(errorText(e)));
        }
      }),
      listen<{ message: number; item: string | null }>("open-reminder", (e) => {
        if (active) {
          invalidatePresentation();
          utilityPosition.current = null;
          setUtility(null);
          setAnalysisView(false);
          setStandby(false);
          restoreScroll.current = null;
          setPanel("对话");
          setTranscript(true);
          setFocus(e.payload.item);
          keepHistory.current = false;
          pageEnd.current = e.payload.message;
          setAnchor(e.payload.message);
          void refresh().catch((e) => setNotice(errorText(e)));
        }
      }),
    ];
    void Promise.all(subs)
      .then(() => {
        if (active) void connect();
      })
      .catch(() => {
        if (active) {
          setConnection("offline");
          setNotice(mobileClient() ? "请确认电脑云仪服务已开启且手机连接同一网络。" : browserClient() ? "请从云仪桌面或命令行重新打开网页端。" : "请从云仪桌面程序连接本地核心。");
        }
      });
    const onVisible=()=>{if(mobileClient() && document.visibilityState==="visible" && active) void connect(true);};
    document.addEventListener("visibilitychange",onVisible);
    return () => {
      document.removeEventListener("visibilitychange",onVisible);
      active = false;
      clearTimeout(redraw);
      subs.forEach((s) => void s.then((unsub) => unsub()).catch(() => {}));
    };
  }, [connect, enqueue, invalidatePresentation, refresh, rememberModal, stream]);
  const anchorVisible =
    anchor !== null && data.messages.some((m) => m.id === anchor);
  useEffect(() => {
    if (!anchorVisible || panel !== "对话") {
      positionedAnchor.current = null;
      return;
    }
    if (focusedPreview || positionedAnchor.current === anchor) return;
    positionedAnchor.current = anchor;
    document.getElementById("msg-" + anchor)?.scrollIntoView({ block: "center" });
  }, [anchor, anchorVisible, panel, focusedPreview]);
  const lastMessage = data.messages.at(-1);
  const followOutput = useCallback(() => {
    const view = thread.current;
    if (panel !== "对话" || anchor !== null || !view || view.closest("[hidden]")) return;
    const answer = !transcript && view.querySelector(':scope > article[data-result="answer"]:last-of-type');
    const canvas = answer && answer.querySelector(':scope > [data-spatial-page]');
    if (canvas && !presentedCanvases.current.has(canvas)) {
      presentedCanvases.current.add(canvas);
      // A canvas has an opening view. Growing detail must not make it open
      // showing references. A reader who already scrolled owns the position.
      if (followTail.current) {
        followTail.current = false;
        view.scrollTop += canvas.getBoundingClientRect().top - view.getBoundingClientRect().top;
      }
      return;
    }
    if (canvas && answer && answer.getAttribute("data-status") === "生成中") return;
    if (followTail.current) view.scrollTop = view.scrollHeight;
  }, [anchor, panel, transcript]);
  useLayoutEffect(() => {
    if (panel !== "对话" || focusedPreview || !thread.current || thread.current.closest("[hidden]")) return;
    const saved = restoreScroll.current;
    restoreScroll.current = null;
    if (!saved || !restoreReadingAnchor(thread.current, saved)) followOutput();
  }, [data.messages, lastMessage?.status, followOutput, panel, focusedPreview, analysisView, utility, transcript]);

  async function readFileBatch(files: File[], workspaceImage: boolean) {
    const ready = currentDrafts.current;
    const missing = currentMissingDrafts.current;
    const analysisMedia = /\.(?:xlsx|csv|pdf|json)$/i;
    const photoBatch = files.some(file => /\.json$/i.test(file.name))
      || [...ready, ...missing].some(file => /\.json$/i.test(file.name)) || workspaceImage;
    const analysis = files.filter(file => analysisMedia.test(file.name)
      || (photoBatch && /\.(?:png|jpe?g)$/i.test(file.name)));
    const images = files.filter(file => file.type.startsWith("image/") && !analysis.includes(file));
    if (analysis.length && (images.length || ready.some(draft => draft.kind === "image"))
        || images.length && ready.some(draft => draft.kind === "analysis")) {
      return "图片和分析材料请分开提交。";
    }
    const kind = analysis.length ? "analysis" : "image";
    const selected = analysis.length ? analysis : images;
    const limit = analysis.length ? 12 : 4;
    if (selected.length !== files.length || !selected.length) {
      return "请选择图片，或使用 XLSX、CSV、PDF、JSON 分析材料。";
    }
    if (ready.length + selected.length > limit) return `一次最多添加 ${limit} ${kind === "image" ? "张图片" : "份分析材料"}。`;
    const unresolved = resolveAttachmentReminders(missing, selected.map(file => ({
      kind, name: file.name || "截图.png", size: file.size,
    })));
    if (ready.length + selected.length + unresolved.length > 12) {
      return "请先移除不再需要的附件，再添加新文件。";
    }
    if (analysis.length && (analysis.some(file => file.size <= 0 || file.size > 5 * 1024 * 1024)
        || [...ready, ...analysis].reduce((sum, item) => sum + item.size, 0) > 12 * 1024 * 1024)) {
      return "分析材料单份最多 5 MB，合计最多 12 MB，不能为空。";
    }
    if (!analysis.length && images.some(file => !file.size || file.size > composerLimits.imageBytes)) {
      return `图片不能为空，单张最多 ${composerLimits.imageBytes / mib} MB。`;
    }
    const next = await Promise.all(selected.map(file => readDraft(file, kind)));
    composerRevision.current++;
    setDrafts(current => [...current, ...next]);
    setMissingDrafts(current => resolveAttachmentReminders(current, next));
  }

  async function addFiles(files: File[]) {
    if (!files.length) return;
    // Paste can occur while the picker and send button are disabled. Keep its
    // File objects in order until the current batch has finished reading.
    if (files.length + pendingFileBatches.current.reduce((count, batch) => count + batch.files.length, 0) > 12) {
      setNotice("最多同时排队读取 12 份附件，请减少文件或等当前附件读完。");
      return;
    }
    pendingFileBatches.current.push({
      files, workspaceImage: Boolean(taskStructured?.acceptsAppend && /新增|补充|追加|补拍/.test(input)),
    });
    composerRevision.current++;
    if (fileReadInProgress.current) return;
    fileReadInProgress.current = true;
    setFilesReading(true);
    setNotice("");
    try {
      let batch;
      while ((batch = pendingFileBatches.current.shift())) {
        try {
          const warning = await readFileBatch(batch.files, batch.workspaceImage);
          if (warning) setNotice(warning);
        } catch (error) {
          setNotice(errorText(error));
        }
      }
    } finally {
      fileReadInProgress.current = false;
      setFilesReading(false);
    }
  }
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
  function changeAppearance(next: Appearance) {
    saveAppearance(next);
    setAppearance(next);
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
  async function loadEarlier() {
    const first = data.messages[0];
    if (!first || loadingEarlier) return;
    invalidatePresentation();
    const at = pageEnd.current;
    keepHistory.current = true;
    followTail.current = false;
    setAnchor(null);
    setLoadingEarlier(true);
    try {
      const older = await call<TimelineData>("timeline", { at: first.id - 1, compact: true });
      if (pageEnd.current !== at || !keepHistory.current) return;
      restoreScroll.current = readAnchor(thread.current);
      setData((current) =>
        current.messages[0]?.id === first.id
          ? {
              ...current,
              older: older.older,
              messages: [...older.messages, ...current.messages],
              surfaces: retainHistorySurfaces(
                older.surfaces ?? [], current.surfaces ?? [],
                new Set(older.messages.map((m) => m.id)),
              ),
            }
          : current,
      );
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setLoadingEarlier(false);
    }
  }
  function page(at: number | null) {
    invalidatePresentation();
    restoreScroll.current = null;
    keepHistory.current = false;
    followTail.current = at === null;
    if (at === null) setAnchor(null);
    pageEnd.current = at;
    void refresh().catch((e) => setNotice(errorText(e)));
  }
  async function run(action: () => Promise<unknown>, changedId?: number) {
    if (activeAction.current) return;
    activeAction.current = true;
    setBusy(true);
    setNotice("");
    try {
      await action();
      const snapshot = await refresh();
      if (changedId && keepHistory.current) {
        // 反馈或重试可能作用于最新一页以外的消息。
        const updated = await call<TimelineData>("timeline", { at: changedId, compact: true });
        const changed = updated.messages.at(-1);
        if (changed?.id === changedId)
          setData((current) => ({
            ...current,
            messages: current.messages.map((m) =>
              m.id === changedId ? changed : m,
            ),
          }));
      }
      return snapshot;
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      activeAction.current = false;
      setBusy(false);
    }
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
  async function retry(question: number, inPlace = false) {
    if (!online || retrying.current.has(question)) return;
    invalidatePresentation();
    if (inPlace) {
      setNotice("");
      editor.current?.focus({preventScroll:true});
    }
    const at = pageEnd.current;
    const submission = latestSubmission.current;
    const oldPage = at !== null || question < windowStart.current;
    retrying.current.add(question);
    setPendingRetries(new Set(retrying.current));
    try {
      const result = await call<{ reply_id?: number }>("chat.retry", { id: question });
      if (!inPlace && result.reply_id && oldPage && pageEnd.current === at && latestSubmission.current === submission) {
        if (at !== null) {
          keepHistory.current = false;
          pageEnd.current = result.reply_id;
        }
        setAnchor(result.reply_id);
      }
      await refresh();
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      retrying.current.delete(question);
      setPendingRetries(new Set(retrying.current));
    }
  }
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
  async function retryFlowchart(id: number) {
    if (!online || flowRetries.has(id)) return;
    setFlowRetries(current => new Set(current).add(id));
    setNotice("");
    try {
      await call("chat.retry_flowchart", { id });
      await refresh();
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setFlowRetries(current => new Set([...current].filter(active => active !== id)));
    }
  }
  function storeParallel(children: ParallelChild[]) {
    saveParallelChildren(children);
    pendingParallel.current = children;
    setParallelChildren(children);
  }
  function updateParallel(child: ParallelChild, record: SubmissionReceipt) {
    const state: ParallelChild["state"] = record.state === "pending" ? "checking" : record.state;
    const children = pendingParallel.current.map(item => item.key === child.key
      ? { ...item, state, question: record.id } : item);
    // Resolved, wholly successful groups should leave no extra interface.
    storeParallel(children.every(item => item.state === "registered") ? [] : children);
  }
  async function resolveParallel(child: ParallelChild) {
    const receipt = await call<SubmissionReceipt>("chat.submission_status", { submission_id: child.key });
    updateParallel(child, receipt);
  }
  async function checkParallel(child: ParallelChild) {
    if (!online || parallelOperations.current.has(child.key)) return;
    parallelOperations.current.add(child.key);
    try { await resolveParallel(child); }
    catch { setNotice("暂时查不到这条任务是否已登记，原文已保留。连接后可重新核对。"); }
    finally { parallelOperations.current.delete(child.key); }
  }
  async function sendParallel(child: ParallelChild) {
    if (parallelOperations.current.has(child.key)) return;
    parallelOperations.current.add(child.key);
    setInFlight(count => count + 1);
    try {
      updateParallel(child, {state:"pending"});
      const receipt = await call<ChatSendResult & {submission_pending?: boolean}>("chat.send", {
        text: child.text, submission_id: child.key,
        ...(child.workScene ? {work_scene_id:child.workScene} : {}),
      });
      if (receipt.id) updateParallel(child, {state:"registered", id:receipt.id});
      else await resolveParallel(child);
    } catch {
      // Both a transport error before delivery and a lost reply after durable
      // registration reach here. Only the core may disambiguate them.
      try { await resolveParallel(child); }
      catch { setNotice("暂时查不到这条任务是否已登记，原文已保留。连接后可重新核对。"); }
    } finally {
      parallelOperations.current.delete(child.key);
      setInFlight(count => count - 1);
    }
  }
  function submitParallel(text: string, workScene?:number) {
    const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (!/^并行处理[：:]$/.test(lines[0] ?? "")) return false;
    const jobs = lines.slice(1).map(line => /^[-•]\s+(.+)$/.exec(line)?.[1]?.trim());
    if (jobs.length < 2 || jobs.length > 3 || jobs.some(job => !job) || new Set(jobs).size !== jobs.length) {
      setNotice("在「并行处理：」下一行起，用短横线逐条列出 2 到 3 个不同任务。");
      return true;
    }
    if (drafts.length || focus || panelFocus) {
      setNotice("并行任务请分别注明材料；先清除当前附件或引用再发送。");
      return true;
    }
    if (pendingParallel.current.length) {
      setNotice("请先在下方处理上一批并行任务的未确认提交。");
      return true;
    }
    let children: ParallelChild[];
    try {
      children = jobs.map(job => ({key:crypto.randomUUID(), text:job!, workScene, state:"checking"}));
      storeParallel(children);
    }
    catch {
      setNotice("无法保存并行提交的恢复信息。草稿保留，请缩短任务文字或逐条发送。");
      return true;
    }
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
    void Promise.allSettled(children.map(sendParallel))
      .then(() => refresh()).catch(error => setNotice(errorText(error)));
    return true;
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
        if (workspaceTask.kind === "structured") revealStructured(workspaceTask.id);
        else void revealWorkbench(workspaceTask.id);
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
    if (!research && !skipChartStyle && !drafts.length && !decisionPending && online && !rootWorkspace && !utility
        && !sendingQuestion) {
      const opened = contentHost.panelPreview.open;
      const scoped = opened && reading.some(message => message.id === opened.messageId) ? opened : undefined;
      const focused = panelFocus && reading.some(message => message.id === panelFocus.message) ? panelFocus : undefined;
      const reply = scoped?.messageId ?? focused?.message
        ?? [...reading].reverse().find(message => message.role === "云仪" && message.status === "完成")?.id;
      const figures = reply === undefined ? [] : reading.find(message => message.id === reply)?.detail.components ?? [];
      const chartTitles = figures.filter(part => part.layout.type === "chart").map(part => part.title);
      const visualTitles = figures.filter(part => ["chart", "diagram"].includes(part.layout.type)).map(part => part.title);
      const compound = figureAndSource(input, chartTitles);
      if (reply !== undefined && compound) {
        const {figure, open} = compound;
        const target = contextualTarget(open, data.messages, undefined, reply);
        if (!target) {
          setNotice("请给出具体的财报链接。当前图表和阅读位置已保留。");
          return;
        }
        const placement = open.placement === "stack" ? "stack" : "compare";
        const revision = composerRevision.current;
        const ticket = invalidatePresentation();
        const block = scoped?.block ?? focused?.block;
        const current = () => composerRevision.current === revision && isPresentationCurrent(ticket);
        setNotice("");
        setInFlight(count => count + 1);
        setPresentationWait({ticket,label:"正在调整图表和打开资料"});
        void call<{target?:ContentTarget;notice?:string}>("workspace.open_content",{text:open.text,kind:open.kind,placement,target})
          .then(async evidence => {
            if (!current()) return;
            if (!evidence.target) { setNotice(evidence.notice || "没有找到可打开的资料。"); return; }
            const result = await call<{handled:boolean;notice?:string}>("chat.figure_layout",{
              reply_id:reply,text:figure,...(block === undefined ? {} : {block}),
            });
            if (!current()) return;
            if (!result.handled) { setNotice("请说出要调整的完整图表标题。"); return; }
            composerRevision.current++;
            setInput("");
            setNotice("");
            placeContent(evidence.target,placement);
          }).catch(error=>{ if (current()) setNotice(errorText(error)); })
          .finally(()=>{
            setInFlight(count=>count-1);
            setPresentationWait(value=>value?.ticket === ticket ? undefined : value);
          });
        return;
      }
      const figureEdit = possibleFigureLayout(input, visualTitles);
      if (reply !== undefined && figures.length && (figureEdit || possibleChartStyle(input))) {
        const revision = composerRevision.current;
        const command = input;
        const block = scoped?.block ?? focused?.block;
        setNotice("");
        setInFlight(count => count + 1);
        void call<{handled:boolean; changed?: string[]; notice?:string}>(figureEdit ? "chat.figure_layout" : "chat.chart_style", {
          reply_id: reply, text: command, ...(block === undefined ? {} : {block}),
        }).then(result => {
          if (composerRevision.current !== revision) return;
          if (!result.handled) {
            submit(true);
            return;
          }
          composerRevision.current++;
          setInput("");
          setNotice(result.notice ?? (result.changed?.length ? `已更新配色：${result.changed.join("、")}。` : "图表已是这个配色。"));
        }).catch(error => {
          if (composerRevision.current === revision) setNotice(errorText(error));
        }).finally(() => setInFlight(count => count - 1));
        return;
      }
    }
    if (!research && !drafts.length && !decisionPending && executionIntent(input)) {
      const last = foregroundQuestion(data.messages, submittedIntent)?.id;
      const recent = readExecutionLocation()?.question;
      const question = utility?.kind === "execution" ? utility.question : recent ?? last;
      if (!question) { setNotice("还没有可打开的工作现场。先交办一件事。"); return; }
      composerRevision.current++;
      setInput("");
      openExecution(question);
      return;
    }
    if (!research && !drafts.length && !decisionPending && (backgroundBoardIntent(input) || taskBoardIntent(input))) {
      const background = backgroundBoardIntent(input);
      composerRevision.current++;
      setInput("");
      openUtility(background ? { kind: "background", visit: ++utilityVisit.current } : { kind: "tasks" });
      return;
    }
    if (!research && !drafts.length && !decisionPending && !utility && !transcript && !rootWorkspace
        && (!focusedPreview || joined)) {
      const rangeYears = linkedRangeCommand(input);
      const rangeQuarters = quarterRangeCommand(input);
      if (rangeYears !== undefined || rangeQuarters !== undefined) {
        const lastAnswer = [...reading].reverse().find(message => message.role === "云仪");
        if (lastAnswer?.status === "完成") {
          const detail = lastAnswer.detail;
          const range = rangeYears !== undefined && linkedPeriods(detail.components ?? [])
            ? {years: rangeYears || undefined}
            : rangeQuarters !== undefined && canFilterQuarters(detail.components ?? [], detail.visual_plan)
              ? {quarters: rangeQuarters || undefined} : null;
          if (range) {
            composerRevision.current++;
            const next = {...periodViews.get(lastAnswer.id), ...range};
            const parts = detail.components ?? [];
            const linked = rangeYears !== undefined ? linkedPeriods(parts) : null;
            if (linked) {
              const end = Number(linked.years.at(-1));
              next.year = next.year && (!next.years || Number(next.year) >= end - next.years + 1)
                ? next.year : linked.years.at(-1);
              const first = linked.group[0]!;
              if (next.year) setPanelFocus({message:lastAnswer.id, block:parts.indexOf(first),
                title:first.title, state:{}, metrics:[], label:`同源数据 · ${next.year} 年`,
                period:{year:next.year, ...(next.years ? {years:next.years} : {})}});
            }
            setReplyPeriod(lastAnswer.id, next);
            setInput("");
            setNotice("");
            return;
          }
        }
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
      return;
    }
    const table = !research && !drafts.length && !decisionPending && online ? tableIntent(input) : null;
    if (table) { openTable(table); return; }
    const navigation = !research && !drafts.length && !decisionPending ? workspaceIntent(input) : null;
    const external = !research && !drafts.length ? externalContentCommand(input) : null;
    if (external) {
      const url = external.url;
      if (decisionPending || !online || external.ambiguous || !url) {
        setNotice("请给出要外开的网页链接，或点网页预览里的「在浏览器中打开」。");
        return;
      }
      const text = input;
      const revision = ++composerRevision.current;
      setInput("");
      setNotice("");
      void openExternal(url).catch(error => {
        if (composerRevision.current === revision) setInput(draft => draft || text);
        setNotice(errorText(error));
      });
      return;
    }
    const open = !research && !drafts.length ? contentCommand(input) : null;
    if (open && decisionPending) { setNotice("请先处理当前待确认事项。"); return; }
    if (open && navigation?.kind !== "source") {
      if (!online) { setNotice("连接本地核心后才能打开内容。"); return; }
      const view = contentHost.session?.view;
      const current = view?.kind === "resource" ? {kind:"resource" as const,resource:view.resource}
        : view?.kind === "web" ? {kind:"web" as const,url:view.url} : undefined;
      if (!open.url && open.recent && current?.kind === "web" && open.kind === "web") {
        setInput("");
        if (open.placement === "compare" || open.placement === "stack") changeContentLayout(open.placement);
        return;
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
          return;
        }
        if (current?.kind === "web") {
          setInput("");
          setNotice("");
          setVisiblePane("preview");
          changeContentLayout(open.placement === "compare" || open.placement === "stack" ? open.placement : "temporary");
          return;
        }
        if (structuredSource) {
          setInput("");
          setNotice("当前报告没有可打开的原始文件。可以提供原文链接或打开已有文件。");
          return;
        }
      }
      openContentRequest(input.trim(),open.kind,open.placement,explicit,!open.recent);
      return;
    }
    const edit = !research && !drafts.length && !decisionPending && focusedPreview ? layoutCommand(input) : undefined;
    if (edit) { setInput(""); setNotice(""); changeContentLayout(edit); return; }
    if (!research && focusedPreview && !drafts.length && !decisionPending && needsLayoutPlanner(input)) {
      if (!online) { setNotice("连接本地核心后才能判断布局。"); return; }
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
      return;
    }

    if (navigation?.kind === "transcript") {
      composerRevision.current++;
      setInput("");
      if (!transcript) showTranscript();
      return;
    }
    if (navigation) { handleWorkspaceIntent(navigation); return; }
    const historicalQuery = !research && !drafts.length ? historicalIntent(input) : undefined;
    if (historicalQuery && !decisionPending) {
      composerRevision.current++;
      setInput("");
      openUtility({ kind: "history", ...historicalQuery, visit: ++utilityVisit.current });
      return;
    }
    if (!online || activeAction.current || (!input.trim() && !drafts.length)) return;
    setStandby(false);
    setStartupAttention(undefined);
    const text = input.trim() || "请看这张图片。";
    const explicitChat = !drafts.length && /^(?:先)?(?:闲聊一下|聊聊|换个话题)[：:\s、，]*/.test(text);
    const activeExecution = utility?.kind === "execution" && !explicitChat && !drafts.some(draft => draft.kind === "analysis")
      ? utility.question : undefined;
    if (!activeExecution) rememberExecutionLocation();
    if (utility && !activeExecution) leaveUtilityForResult();
    if (!research && submitParallel(text,activeExecution)) return;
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
    // An explicit message/component reference wins over ambient analysis context.
    const selectedTask = (!focusedPreview || keepJoinedContent) && !activeExecution && !transcript && !explicitChat && !change && !focus && !panelFocus && !sending.length ? taskWorkbench?.id : undefined;
    const appendToWorkspace = taskStructured?.acceptsAppend && (taskStructured.domain === "csv"
      ? /^(?:请)?(?:更新|替换|修订)(?:这份|当前)?\s*(?:CSV|数据|来源)(?:\s*(?:数据|来源))?[。！!]?$/i.test(text)
      : /新增|补充|追加|补拍/.test(text));
    const structuredSubmission = sending[0]?.kind === "analysis" || (appendToWorkspace && sending.length > 0);
    const selectedStructured = (!focusedPreview || keepJoinedContent) && !activeExecution && rootWorkspace?.kind === "structured" && !transcript && !explicitChat && !change && !focus && !panelFocus && (!sending.length || appendToWorkspace) ? taskStructured?.id : undefined;
    if ((!focusedPreview || keepJoinedContent) && !activeExecution && !transcript && !explicitChat && rootWorkspace && !sending.length) {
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
    // The first submit can happen while the answer lane is still hidden.
    const measured = [mainContent.current, sceneGrid.current].find(lane=>lane?.clientWidth && lane.clientHeight);
    const focusHeight = Number.parseInt(thread.current?.style.getPropertyValue("--focus-viewport-height") ?? "",10);
    const viewport = {
      ...(mobileClient() ? {device:"mobile"} : {}),
      width: Math.min(8192, Math.max(1, measured?.clientWidth || window.innerWidth)),
      height: Math.min(8192, Math.max(1, focusHeight > 0 ? focusHeight : measured?.clientHeight || window.innerHeight - 96)),
    };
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
  async function revealWorkbench(id: number) {
    setTranscript(false);
    if (pausedScene === "work" && workspaceTask?.kind === "analysis" && workspaceTask.id === id) {
      resumeScene(); return;
    }
    resetPausedScene();
    focusWorkspaceTask({ kind: "analysis", id });
    analysisOrigin.current = readAnchor(thread.current);
    contentHost.closeVisible?.();
    setAnalysisView(true);
  }
  function revealStructured(id: number) {
    setTranscript(false);
    if (pausedScene === "work" && workspaceTask?.kind === "structured" && workspaceTask.id === id) {
      resumeScene(); return;
    }
    resetPausedScene();
    analysisOrigin.current = readAnchor(thread.current);
    contentHost.closeVisible?.();
    focusWorkspaceTask({ kind: "structured", id });
    setAnalysisView(true);
  }
  async function updateWorkbench(patch: WorkbenchPatch) {
    if (!taskWorkbench) return;
    const result = await call<{ applied: boolean; workbenches: WorkbenchSnapshot[] }>("workbench.update", {
      id: taskWorkbench.id, version: taskWorkbench.version, ...patch,
    });
    const latest = await refresh();
    if (!latest?.workbenches?.some(bench => bench.id === taskWorkbench.id)) setRecoveredWorkbench(result.workbenches[0]);
    if (!result.applied) throw new Error("筛选刚刚更新，请重试这个操作。");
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
  async function act(
    surface: Surface,
    action: string,
    extra?: Record<string, unknown>,
  ) {
    const stopping = surface.kind === "run" && action === "stop";
    if (!stopping && activeAction.current) return;
    if (!stopping) {
      activeAction.current = true;
      setBusy(true);
      setPendingSurfaceAction({ id: surface.id, action });
    }
    setSurfaceError(null);
    try {
      // 动作响应带回该实例的最新状态，界面不必为一次点击重取整页时间线。
      const result = await call<{ applied: boolean; surface: Surface }>(
        "surface.act",
        {
          id: surface.id,
          action,
          ...(stopping ? {} : { revision: surface.revision }),
          ...extra,
        },
      );
      setData((current) => ({
        ...current,
        surfaces: mergeSurface(current.surfaces ?? [], result.surface),
      }));
      enqueue(result.surface);
    } catch (e) {
      setSurfaceError({ id: surface.id, text: errorText(e) });
    } finally {
      if (!stopping) {
        activeAction.current = false;
        setBusy(false);
        setPendingSurfaceAction(null);
      }
    }
  }
  function openModal(surface: Surface) {
    dismissed.current.delete(surface.id);
    enqueue(surface);
  }
  function closeModal() {
    const [closed] = modals;
    if (!closed) return;
    dismissed.current.add(closed.id);
    setModals((current) => current.filter((item) => item.id !== closed.id));
  }
  const byMessage = useMemo(() => indexSurfaces(data.surfaces ?? []), [data.surfaces]);
  const messages = useMemo(() => withPendingReplies(data.messages), [data.messages]);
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
  const foreground = foregroundQuestion(messages, submittedIntent);
  const candidate = submittedIntent
    ? (foreground && foreground.id > submittedIntent.after ? foreground : undefined)
    : foreground;
  const answerByQuestion = useMemo(() => new Map(messages.flatMap((m) =>
    m.role === "云仪" && m.reply_to != null ? [[m.reply_to, m.id] as const] : [])), [messages]);
  const resultCandidate = candidate && messages.find(message=>message.id === answerByQuestion.get(candidate.id));
  const hasLiveResult = useReplyReady(stream,candidate?.id);
  const liveFrame = useReplyReady(stream,candidate?.id,true);
  const hasLiveFrame = liveFrame && Boolean(candidate && !suppressedReplies.current.has(candidate.id));
  const displayCandidate = presentableReply(resultCandidate) || (hasLiveResult && Boolean(candidate && !suppressedReplies.current.has(candidate.id)));
  const reading = useMemo(() => {
    if (transcript) return messages;
    if (!candidate || displayCandidate || hasLiveFrame || (candidate.status !== "发送中" && candidate.status !== "已取消")) {
      return readingMessages(messages, relatedReading, submittedIntent);
    }
    const previous = submittedIntent?.previous ?? [...messages].reverse().find(message =>
      message.role === "云仪" && message.reply_to != null && message.reply_to < candidate.id && presentableReply(message))?.reply_to;
    const kept = previous ? readingMessages(messages,relatedReading,{text:"",after:candidate.id,previous}) : [];
    // A waiting approval must still be available, without inserting an empty reply.
    return [...kept,candidate];
  }, [messages, transcript, relatedReading, submittedIntent,candidate,displayCandidate,hasLiveFrame]);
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
  function slot(surface: Surface, children?: ReactNode) {
    return <SurfaceSlot key={surface.id} surface={surface} busy={busy}
      pendingAction={pendingSurfaceAction?.id === surface.id ? pendingSurfaceAction.action : undefined}
      act={(action, extra) => act(surface, action, extra)} onOpen={() => openModal(surface)}
      error={surfaceError?.id === surface.id ? surfaceError.text : undefined}>
      {children}
    </SurfaceSlot>;
  }
  function messageSurfaces(message: number) {
    const attached = byMessage.get(message) ?? [];
    return attached.map(surface => surface.kind === "run" ? null : slot(surface));
  }
  function activeStep(question?: number | null) {
    if (question == null) return undefined;
    const active = byMessage.get(question)?.find(surface => surface.kind === "run"
      && surface.payload.state === "执行中");
    return active?.payload.step ? toolLabel(active.payload.step) : undefined;
  }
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
  const [visiblePending, setVisiblePending] = useState<ReadonlySet<string>>(new Set());
  const [waitingOpen, setWaitingOpen] = useState(false);
  const [pendingDestination, setPendingDestination] = useState<string | null>(null);
  useEffect(() => {
    if (panel !== "对话" || !thread.current || typeof IntersectionObserver === "undefined") return;
    const seen = new Set<string>();
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!active) return;
      for (const { isIntersecting, target } of entries) {
        const id = (target as HTMLElement).dataset.pendingSurface!;
        if (isIntersecting) seen.add(id);
        else seen.delete(id);
      }
      setVisiblePending(new Set(seen));
    }, { root: thread.current });
    for (const node of thread.current.querySelectorAll("[data-pending-surface]")) observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [data.surfaces, reading, panel, transcript, analysisView, focusedPreview, utility]);

  useEffect(() => {
    if (pendingDestination === null || panel !== "对话") return;
    const destination = document.getElementById("pending-" + pendingDestination);
    if (!destination) return;
    destination.scrollIntoView({ block: "center" });
    destination.focus({ preventScroll: true });
    setPendingDestination(null);
  }, [pendingDestination, data.surfaces, messages, panel]);

  const waiting = (data.surfaces ?? []).filter(
    (surface) => requiresDecision(surface) && !visiblePending.has(surface.id),
  );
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
  const place = contentHost.layout.placement;
  const scene = projectWorkspace({
    base: utility ? "utility" : welcome ? "standby" : (rootWorkspace || workspacePending) && !transcript ? "workspace" : "reading",
    hasContent:canKeepBase, preview:focusedPreview, placement:place, width:sceneWidth, height:sceneHeight, pane:visiblePane,
  });
  const {joined, compactPair, baseVisible, previewVisible, expanded} = scene;
  const stack = place === "stack";
  const baseMinimum = stack ? 200 : 380;
  const previewMinimum = stack ? 250 : 360;
  const span = Math.max(1, stack ? sceneHeight : sceneWidth);
  const minPreviewPercent = Math.max(34, 100 * previewMinimum / span);
  const maxPreviewPercent = Math.min(66, 100 * (span - baseMinimum) / span);
  const visibleShare = (share: number) => Math.min(maxPreviewPercent, Math.max(minPreviewPercent, share));
  const shownShare = visibleShare(dragShare ?? contentHost.layout.share);
  const reportedPercent = (share: number) => Math.round(share * 10) / 10;
  useLayoutEffect(() => {
    const previous = resizingFocus.current;
    resizingFocus.current = null;
    // The compact selector and the wide divider replace one another on resize.
    // Only recover focus lost with that control, never interrupt other input.
    if (!previous || previous.isConnected || document.activeElement !== document.body) return;
    const replacement = compactPair
      ? scenePanes.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      : sceneDivider.current;
    replacement?.focus({ preventScroll: true });
  }, [sceneWidth, sceneHeight, compactPair]);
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
  const followAnswerId = showFollowQuestion ? answerByQuestion.get(showFollowQuestion.id) : undefined;
  const followAnswer = followAnswerId !== undefined ? messages.find(m => m.id === followAnswerId) : undefined;
  const localAnalysisReply = followAnswer && Boolean(followAnswer.detail.structured || followAnswer.detail.workbench);
  const activeCommands = [...new Set([
    ...(data.streams ?? []).map(frame=>frame.question),
    ...data.messages.filter(message=>message.role==="用户" && message.status==="发送中").map(message=>message.id),
  ])].filter(id=>!data.messages.some(message=>message.id===id && message.status!=="发送中"));
  const foregroundWaiting = foreground?.status === "等待授权" || Boolean(foreground
    && byMessage.get(foreground.id)?.some(requiresDecision));
  const activeCommand = utility?.kind === "execution" || utility?.kind === "tasks" ? undefined
    : candidate && activeCommands.includes(candidate.id) ? candidate.id
    : activeCommands.length === 1 ? activeCommands[0] : undefined;
  const backgroundHandoff = submittedIntent && candidate && resultCandidate?.status === "完成" && resultCandidate.detail.background_task
    ? candidate.id+":"+resultCandidate.detail.background_task : undefined;
  const tableQuestion = tableFollow && tableFollow.key === activeTable()?.key
    ? messages.find(message => message.role === "用户" && message.id > tableFollow.after && (tableFollow.question === undefined
      ? !message.body_preview && message.body === tableFollow.text : message.id === tableFollow.question))
    : undefined;
  const tableAnswer = tableQuestion && messages.find(m => m.id === answerByQuestion.get(tableQuestion.id));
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
        {compactPair && <nav ref={scenePanes} className="scene-panes" aria-label="切换工作区内容">
          <Button variant="quiet" aria-pressed={visiblePane === "content"} onClick={() => setVisiblePane("content")}>工作内容</Button>
          <Button variant="quiet" aria-pressed={visiblePane === "preview"} onClick={() => setVisiblePane("preview")}>预览内容</Button>
        </nav>}
        <div ref={sceneGrid} className="scene-grid" data-placement={joined && !compactPair ? place : undefined}
          data-preview={previewVisible || undefined}
          style={{"--preview-share":(dragShare ?? contentHost.layout.share) + "%",
            "--split-base-min":baseMinimum + "px", "--split-preview-min":previewMinimum + "px"} as import("react").CSSProperties}>
        {joined && !compactPair && <div ref={sceneDivider} className="scene-divider" role="separator" tabIndex={0}
          aria-label="调整预览大小" aria-orientation={place === "stack" ? "horizontal" : "vertical"}
          aria-valuemin={reportedPercent(minPreviewPercent)} aria-valuemax={reportedPercent(maxPreviewPercent)}
          aria-valuenow={reportedPercent(shownShare)}
          onPointerDown={event=>{
            if (event.button !== 0) return;
            invalidatePresentation();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {id:contentHost.session!.id,share:contentHost.layout.share};
          }}
          onPointerMove={event=>{
            const current = drag.current;
            const bounds = sceneGrid.current?.getBoundingClientRect();
            if (!current || !bounds || current.id !== contentHost.session?.id
                || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const fraction = place === "stack" ? (bounds.bottom-event.clientY)/bounds.height
              : (bounds.right-event.clientX)/bounds.width;
            current.share = boundedShare(fraction*100);
            setDragShare(current.share);
          }}
          onPointerUp={event=>{
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const current = drag.current;
            drag.current = undefined;
            setDragShare(undefined);
            if (current?.id === contentHost.session?.id && current) contentHost.changeLayout(current.share);
          }}
          onLostPointerCapture={()=>{drag.current=undefined;setDragShare(undefined);}}
          onKeyDown={event=>{
            const wider = place === "stack" ? "ArrowUp" : "ArrowLeft";
            const smaller = place === "stack" ? "ArrowDown" : "ArrowRight";
            const next = event.key === "Home" ? 34 : event.key === "End" ? 66
              : event.key === wider ? shownShare+4 : event.key === smaller ? shownShare-4 : undefined;
            if (next !== undefined) {
              event.preventDefault();
              const requested = boundedShare(next);
              if (visibleShare(requested) !== shownShare) contentHost.changeLayout(requested);
            }
          }} />}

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
          {transcript && data.older && (
            <Button variant="bare" disabled={loadingEarlier} onClick={loadEarlier}>
              更早的记录
            </Button>
          )}
          {transcript && data.newer && (
            <Button variant="bare" onClick={() => page(null)}>返回最新记录</Button>
          )}
          {reading.map((original) => {
            const full = original.body_preview ? historicalQuestions.bodies.get(original.id) : undefined;
            const m = full?.body === undefined ? original : { ...original, body: full.body, body_preview: undefined };
            const userMessage = m.role === "用户";
            const actions = messageSurfaces(m.id);
            const controlsOnly = userMessage && !transcript;
            const hasActions = actions.some(Boolean);
            if (controlsOnly && !hasActions && m.status !== "失败") return null;
            if (!transcript && m.role === "云仪" && m.status === "生成中" && !presentableReply(m)
                && !(m.reply_to === candidate?.id && hasLiveFrame)) return null;
            const copyable = (userMessage || m.role === "云仪") && m.status !== "生成中" && !m.body_preview && m.body.trim();
            const messageMeta = <div className="meta">
              {!userMessage && <BrandMark />}
              {!userMessage && <b>{m.role}</b>}
              {m.detail.classroom && <small>课堂演练</small>}
              {m.item && <span>{m.item}</span>}
              <time dateTime={m.created} tabIndex={userMessage ? 0 : undefined}>{localTime(m.created)}</time>
              {(m.status === "回答中断" || m.status === "已停止") && <small>{m.status}</small>}
            </div>;
            return <article
              key={
                m.role === "云仪" && m.reply_to ? "reply-" + m.reply_to : m.id
              }
              id={m.id < 0 ? "reply-in-progress-" + m.reply_to : "msg-" + m.id}
              data-author={controlsOnly ? undefined : userMessage ? "user" : "assistant"}
              data-result={transcript ? undefined : controlsOnly ? "action" : "answer"}
              data-status={m.status}
              className={anchor === m.id ? "highlight" : ""}
            >
              {transcript && !userMessage && messageMeta}
              {!transcript && (m.status === "回答中断" || m.status === "已停止") &&
                <p className="reply-terminal" role="status">{m.status}</p>}
              {!controlsOnly && (m.body_preview ? <QuestionPreview
                text={m.body} id={m.id} state={full} load={historicalQuestions.load}
              /> : <MessageContent
                message={m}
                stream={stream}
                onGrow={followOutput}
                visible={panel === "对话"}
                mainWorkspace={!transcript}
                questionText={data.messages.find(question=>question.id === m.reply_to)?.body ?? (candidate?.id===m.reply_to?candidate?.body:undefined)}
                periodView={periodViews.get(m.id)}
                onPeriod={m.detail.components?.some(part => part.period_binding) ? view => setReplyPeriod(m.id, view) : undefined}
                resources={m.resources}
                onOpen={contentHost.openResource}
              />)}
              {!controlsOnly && m.role !== "云仪" && <MessageResources
                resources={m.resources}
                body={m.body}
                onOpen={contentHost.openResource}
              />}
              {transcript && m.detail.content_url && <p><WebLink href={m.detail.content_url}>重新打开网页</WebLink></p>}
              {transcript && m.detail.table_panel && <Button variant="quiet"
                onClick={() => openTablePanel(m.detail.table_panel!.id, m.detail.table_panel!.block)}>
                打开表格：{m.detail.table_panel.title}
              </Button>}
              {m.detail.retry_flowchart && <Button variant="quiet" disabled={!online || flowRetries.has(m.id)}
                onClick={() => void retryFlowchart(m.id)}>{flowRetries.has(m.id) ? "正在重试流程图…" : "重试流程图"}</Button>}
              {m.detail.structured && <Button variant="quiet" onClick={() => revealStructured(m.detail.structured!)}>打开结构化分析</Button>}
              {m.detail.workbench && <Button variant="quiet" data-preview-trigger={`workbench-${m.detail.workbench}`}
                onClick={() => void revealWorkbench(m.detail.workbench!)}>打开数据工作台</Button>}
              {m.status === "失败" && <p>{retryFeedback(m)}</p>}
              {m.detail.source && <p>来源：{m.detail.source}</p>}
              {m.detail.observation && m.detail.background_task && <Button variant="quiet"
                onClick={() => openUtility({ kind: "background", task: m.detail.background_task!, visit: ++utilityVisit.current })}>
                查看监控任务
              </Button>}
              {(data.background ?? []).filter((task) => task.source === m.id).map((task) => (
                <div className="feedback" key={task.id}>
                  <p>{task.name} · {task.blocked ? "等待授权" : task.error ?? task.state}
                    {task.due && ` · 下次 ${new Date(task.due).toLocaleString()}`}
                  </p>
                  {task.first_sample && <p role="status">
                    {firstSampleLabels[task.first_sample.state] ?? "首次采样待核实"}
                    {task.first_sample.reason && `：${task.first_sample.reason}`}
                  </p>}
                  <Button variant="bare" onClick={() => openUtility({
                    kind: "background", task: task.id, visit: ++utilityVisit.current,
                  })}>管理后台任务</Button>
                </div>
              ))}
              {!userMessage && Boolean(copyable) && <MessageCopy author="assistant" />}
              {actions}
              {userMessage && transcript && <div className="user-message-footer">
                {messageMeta}
                {Boolean(copyable) && <MessageCopy author="user" />}
              </div>}
            </article>;
          })}
          {data.tasks.map((t) => (
            <WorkDirectory key={t.id} task={t} run={run} />
          ))}
          {(byMessage.get(null) ?? []).map((surface) => (
            <SurfaceSlot key={surface.id} surface={surface} busy={busy}
              pendingAction={pendingSurfaceAction?.id === surface.id ? pendingSurfaceAction.action : undefined}
              act={(action, extra) => act(surface, action, extra)}
              onOpen={() => openModal(surface)} />
          ))}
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
          onAnalysis={id => { leaveUtilityForResult(); void revealWorkbench(id); }} />}
        {utility?.kind === "history" && <WorkspaceHistory key={utility.visit}
          initial={utility.query} direct={utility.direct} presentation={utility.presentation} onTranscript={showTranscript}
          onJump={jumpFromUtility}
          onResume={(id, kind) => {
            if (kind === "turn") openExecution(id);
            else {
              leaveUtilityForResult();
              if (kind === "structured") revealStructured(id);
              else void revealWorkbench(id);
            }
          }}
          onResource={resource => { setShowUtilityResource(true); contentHost.openResource(resource); }} />}
        </WorkspaceReveal>}
          </ActiveResourcePreview.Provider>
          </PanelExpandContext.Provider>
        </PanelFocusContext.Provider>
        </div>
        </div>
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
        {parallelChildren.some(child => child.state !== "registered") && <section className="chat-notice parallel-submission-notice" aria-label="并行提交状态">
          <ul>{parallelChildren.map(child => <li key={child.key}>
            {child.text.length > 96 ? <Disclosure label={child.text.slice(0, 96) + "…"}><p>{child.text}</p></Disclosure>
              : <span>{child.text}</span>}
            <small role="status">{child.state === "registered" ? " · 已登记" : child.state === "missing" ? " · 未登记" : " · 待核对"}</small>
            {child.state === "checking" && <Button variant="quiet" type="button" disabled={!online}
              onClick={() => void checkParallel(child)}>核对登记</Button>}
            {child.state === "missing" && <>
              <Button variant="quiet" type="button" disabled={!online} onClick={() => void sendParallel(child)}>仅重试这条</Button>
              <Button variant="quiet" type="button" onClick={() => {
                if (parallelOperations.current.has(child.key)) return;
                const remaining = pendingParallel.current.filter(item => item.key !== child.key);
                try { storeParallel(remaining.some(item => item.state !== "registered") ? remaining : []); }
                catch { setNotice("暂时无法清除这条恢复记录，任务原文仍保留。"); }
              }}>放弃重试</Button>
            </>}
          </li>)}</ul>
        </section>}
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
        {startupDecision && <section className="startup-attention" aria-label="待确认事项">
          <div><strong>有一项操作等你确认</strong><p>打开后可以核对内容，再决定是否继续。</p></div>
          <Button variant="quiet" onClick={() => {
            setStartupAttention(undefined);
            if (startupDecision.container === "modal") openModal(startupDecision);
            else if (startupDecision.message !== null) {
              locate(startupDecision.message); setPendingDestination(startupDecision.id);
            }
          }}>查看待确认</Button>
        </section>}
        {waiting.length > 0 && (
          <Disclosure className="surface-notice" open={waitingOpen} onOpenChange={setWaitingOpen} label={`${waiting.length} 项等待你的确认`}>
            <ul>
              {waiting.map((surface) => (
                <li key={surface.id}>
                  <Button variant="bare" type="button" onClick={() => {
                    if (surface.message !== null) locate(surface.message);
                    setPendingDestination(surface.id);
                    setWaitingOpen(false);
                  }}>
                    {surface.payload.label || surface.payload.target
                      || data.messages.find((message) => message.id === surface.message)?.body
                      || surface.payload.tool_name || surface.state}
                  </Button>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
        <CommandStatus stream={stream} online={online} sending={(presentationWait ? inFlight > 1 : sendingQuestion) || workspacePending || foregroundWaiting}
          local={presentationWait && !presentationWait.cancelled && isPresentationCurrent(presentationWait.ticket) ? {
            label:presentationWait.label,cancel:()=>{
              invalidatePresentation();
              setPresentationWait(current=>current ? {...current,cancelled:true} : current);
              editor.current?.focus({preventScroll:true});
            },
          } : undefined}
          question={activeCommand} step={activeStep(activeCommand)}
          waiting={foregroundWaiting} count={activeCommands.length}
          background={backgroundHandoff}
          onStop={id=>{
            editor.current?.focus({preventScroll:true});
            return stopReply(id);
          }}
          onTasks={()=>openUtility({kind:"tasks"})}
          onBackground={key=>openUtility({kind:"background",task:key.slice(key.indexOf(":")+1),visit:++utilityVisit.current})} />
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {(drafts.length > 0 || missingDrafts.length > 0) && (
            <div className="attachment-drafts" aria-label={missingDrafts.length ? "待发送附件"
              : drafts[0]?.kind === "analysis" ? "待分析的材料" : "待发送的图片"}>
              {missingDrafts.length > 0 && <p className="attachment-missing-hint" role="status" id="composer-attachment-hint">
                附件未随草稿恢复。请重新选择，或移除不再需要的附件。
              </p>}
              {missingDrafts.map((draft, index) => (
                <div className="attachment-draft attachment-draft-missing" key={`missing-${draft.name}-${index}`}>
                  <span className="analysis-file-draft" title={draft.name}><Icon name="file" size="small" />{draft.name}</span>
                  <small>需要重新选择</small>
                  <IconButton compact variant="default" icon="close" label={`移除待重新选择的 ${draft.name}`}
                    onClick={event => {
                      if (event.detail === 0) editor.current?.focus({preventScroll:true});
                      composerRevision.current++;
                      setMissingDrafts(current => current.filter((_, i) => i !== index));
                    }} />
                </div>
              ))}
              {drafts.map((draft, index) => (
                <div className="attachment-draft" key={`${draft.name}-${index}`}>
                  {draft.kind === "image" ? <img src={draft.preview} alt={draft.name} />
                    : <span className="analysis-file-draft" title={draft.name}><Icon name="file" size="small" />{draft.name}</span>}
                  <IconButton compact variant="default" icon="close"
                    label={`移除 ${draft.name}`}
                    onClick={event => {
                      if (event.detail === 0) editor.current?.focus({preventScroll:true});
                      composerRevision.current++;
                      setDrafts((current) => current.filter((_, i) => i !== index));
                    }}
                  />
                </div>
              ))}
            </div>
          )}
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
          <input
            ref={filePicker}
            type="file"
            accept="image/*,.xlsx,.csv,.pdf,.json"
            multiple
            hidden
            onChange={(event) => {
              setPickerStatus("");
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void addFiles(files);
            }}
          />
          <IconButton className="attach-image" icon="add" label="添加图片或分析文件"
            disabled={busy || filesReading || drafts.length >= (drafts[0]?.kind === "analysis" ? 12 : 4)}
            onClick={openAttachmentPicker}
          />
          {(inputTooLarge || draftNotSaved || filesReading || pickerStatus) && <p className="composer-draft-status" id="composer-draft-status" role="status">
            {pickerStatus}
            {inputTooLarge && `指令超过 ${composerLimits.inputBytes / mib} MB，原文未截断、未发送。请拆分后再试。`}
            {draftNotSaved && " 无法保存到草稿，刷新前请先复制原文。"}
            {filesReading && " 正在读取附件…"}
          </p>}
          <Textarea variant="composer"
            ref={editor}
            onFocus={() => setPickerStatus("")}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);
              if (files.some(file => file.type.startsWith("image/") || /\.(?:xlsx|csv|pdf|json)$/i.test(file.name))) {
                event.preventDefault();
                const plain = event.clipboardData.getData("text/plain");
                if (plain) {
                  const target = event.currentTarget;
                  target.setRangeText(plain, target.selectionStart, target.selectionEnd, "end");
                  composerRevision.current++;
                  setInput(target.value);
                }
                void addFiles(files);
              }
            }}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            aria-label="消息"
            aria-invalid={inputTooLarge || undefined}
            aria-describedby={inputTooLarge || draftNotSaved || filesReading ? "composer-draft-status" : undefined}
            value={input}
            onChange={(e) => { composerRevision.current++; setInput(e.target.value); }}
            placeholder={activeTable() ? "筛选或询问这份表格…" : !utility && !focusedPreview && rootWorkspace ? "继续调整这项分析…" : "输入指令或提问…"}
          />
          <IconButton variant="primary" icon="up" label="发送"
            type="submit"
            aria-describedby={missingDrafts.length ? "composer-attachment-hint" : undefined}
            disabled={inputTooLarge || busy || filesReading || missingDrafts.length > 0 || (!online && (drafts.length > 0 || modals.length > 0 ||
              !(backgroundBoardIntent(input) || taskBoardIntent(input) || executionIntent(input) || (!decisionPending && (historicalIntent(input) || workspaceIntent(input)))))) ||
              (!input.trim() && !drafts.length)}
          />
        </form>
        </div>
      </main>
      {settingsOpened && (
        <Suspense fallback={<div className="preferences-loading" />}>
          <Preferences
            open={panel === "设置"}
            appearance={appearance}
            changeAppearance={changeAppearance}
            settings={settings}
            refresh={readSettings}
            settingsReadFailed={settingsReadFailed}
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
