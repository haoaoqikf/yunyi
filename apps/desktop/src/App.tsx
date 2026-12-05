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
import { listen } from "@tauri-apps/api/event";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  call,
  errorText,
  validEnvelope,
  type ChatSendResult,
  type TimelineData,
  type SettingsData,
  type Task,
  type ChatMessage,
  type ReplySnapshot,
  type Activity,
  type Surface,
  type PanelFocus,
} from "./client";
import { readAnalysisView, readWorkspaceTask, saveAnalysisView, saveWorkspaceTask, type WorkspaceProgress, type WorkspaceTask } from "./workspaceTask";
import { CopyContextMenu, MessageCopy } from "./ClipboardActions";
import { SurfaceSlot } from "./SurfaceHost";
import { runNumber } from "./RunSurface";
import { ModalHost } from "./ModalHost";
import { PanelFocusContext } from "./panel/focus";
import { indexSurfaces, mergeSnapshot, mergeSurface, retainHistorySurfaces } from "./surfaceState";
import { readCachedSettings, saveCachedSettings } from "./settingsCache";
import { readAppearance, saveAppearance, syncNativeTitlebar, type Appearance } from "./appearance";
import { BrandMark } from "./design-system/icons/BrandMark";
import {
  MessageContent,
  ReplyStream,
  withPendingReplies,
} from "./StreamingReply";
import { MessageResources, ActiveResourcePreview } from "./Resources";
import { PanelExpandContext } from "./panel/expand";
import type { WorkbenchPatch, WorkbenchSnapshot } from "./DataWorkbench";
import { WorkspaceObjective, WorkspaceRoot, type RootWorkspace } from "./WorkspaceRoot";
import { historicalIntent, WorkspaceHistory } from "./WorkspaceHistory";
import { taskBoardIntent, WorkspaceTasks } from "./WorkspaceTasks";
import { WorkspaceLayout, WorkspaceSurfaces, readAnchor, restoreReadingAnchor, useWorkspaceSurfaces, type ReadingAnchor } from "./WorkspaceSurfaces";
import { Button } from "./design-system/components/Button";
import { IconButton } from "./design-system/components/IconButton";
import { Textarea } from "./design-system/components/Textarea";
import { Icon } from "./design-system/icons/Icon";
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
const DailyChart = lazy(() => import("./Chart"));
const Preferences = lazy(() => import("./Preferences"));

function WorkDirectory({
  task,
  run,
}: {
  task: Task;
  run: (fn: () => Promise<unknown>) => void;
}) {
  const [dir, setDir] = useState(task.directory);
  if (task.state === "完成") return null;
  return (
    <div className="task">
      <strong>{task.goal}</strong> · {task.state}
      {task.state === "执行中" ? (
        <button onClick={() => run(() => call("task.cancel", { id: task.id }))}>
          取消委托
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(() => call("task.confirm", { id: task.id, directory: dir }));
          }}
        >
          <label>
            工作目录
            <input
              required
              value={dir}
              onChange={(e) => setDir(e.target.value)}
            />
          </label>
          <button>确认目录并执行</button>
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

interface ImageDraft {
  name: string;
  media_type: string;
  content_base64: string;
  preview: string;
}

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

function readImage(file: File): Promise<ImageDraft> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取图片失败。"));
    reader.onload = () => {
      const value = String(reader.result ?? "");
      const comma = value.indexOf(",");
      if (comma < 0) {
        reject(new Error("读取图片失败。"));
        return;
      }
      resolve({
        name: file.name || "截图.png",
        media_type: file.type || "image/png",
        content_base64: value.slice(comma + 1),
        preview: value,
      });
    };
    reader.readAsDataURL(file);
  });
}
export default function App() {
  const latestSubmission = useRef(0);
  const [inFlight, setInFlight] = useState(0);
  const sendingQuestion = inFlight > 0;
  const [data, setData] = useState(empty);
  const [stream] = useState(() => new ReplyStream());
  const [settings, setSettings] = useState<SettingsData | null>(
    readCachedSettings,
  );
  const [panel, setPanel] = useState("对话");
  const [settingsOpened, setSettingsOpened] = useState(false);
  const [appearance, setAppearance] = useState(readAppearance);
  const toolbar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (toolbar.current) return syncNativeTitlebar(toolbar.current);
  }, []);
  const [focus, setFocus] = useState<string | null>(null);
  const [panelFocus, setPanelFocus] = useState<PanelFocus | null>(null);
  const [input, setInput] = useState("");
  const [drafts, setDrafts] = useState<ImageDraft[]>([]);
  const filePicker = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState("");
  const [surfaceError, setSurfaceError] = useState<{ id: string; text: string } | null>(null);
  const [connection, setConnection] = useState<
    "starting" | "ready" | "offline"
  >("starting");
  const online = connection === "ready";
  const [loaded, setLoaded] = useState(false);
  const authority = useRef(false);
  const preview = useRef(false);
  const connectSequence = useRef(0);
  const [busy, setBusy] = useState(false);
  const activeAction = useRef(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [anchor, setAnchor] = useState<number | null>(null);
  const positionedAnchor = useRef<number | null>(null);
  // 弹窗队列：只在本次运行中由新出现的实例填充，重开应用不会自动弹窗。
  const [modals, setModals] = useState<Surface[]>([]);
  const dismissed = useRef(new Set<string>());
  const modalVersions = useRef(new Map<string, Pick<Surface, "revision" | "phase">>());
  const thread = useRef<HTMLElement>(null);
  const layoutRoot = useRef<HTMLDivElement>(null);
  const settingsEntry = useRef<HTMLButtonElement>(null);
  const [historyQuery, setHistoryQuery] = useState<string | null>(null);
  const [tasksOpen, setTasksOpen] = useState(false);
  const restoreScroll = useRef<ReadingAnchor | null>(null);
  const followTail = useRef(true);
  const editor = useRef<HTMLTextAreaElement>(null);
  const decisionPending = modals.length > 0 || (data.surfaces ?? []).some(
    surface => surface.phase === "pending" && surface.kind !== "run" && surface.actions.length > 0,
  );
  const [analysisView, setAnalysisViewState] = useState(readAnalysisView);
  function setAnalysisView(visible: boolean) {
    saveAnalysisView(visible);
    setAnalysisViewState(visible);
  }
  const sideSurface = useWorkspaceSurfaces({
    root: layoutRoot, thread, editor, restoreScroll, chatVisible: panel === "对话",
    discoveryItems: data.discovery?.items ?? [],
    discoveryAllowed: !analysisView && loaded && online && !decisionPending && anchor === null && !data.newer,
  });
  const previewLayout = sideSurface.layout;
  const { invalidatePresentation, presentPanel, openWorkbench, workbenchId } = sideSurface;
  const [workspaceTask, setWorkspaceTask] = useState<WorkspaceTask | null>(readWorkspaceTask);
  const workspaceTaskRevision = useRef(0);
  function focusWorkspaceTask(task: WorkspaceTask | null) {
    workspaceTaskRevision.current++;
    saveWorkspaceTask(task);
    setWorkspaceTask(task);
  }
  const [inlineRowsFor, setInlineRowsFor] = useState<number>();
  const [recoveredWorkbench, setRecoveredWorkbench] = useState<WorkbenchSnapshot>();
  const workbench = data.workbenches?.find(bench => bench.id === workbenchId)
    ?? (recoveredWorkbench?.id === workbenchId ? recoveredWorkbench : undefined);

  const taskWorkbench = data.workbenches?.find(bench => bench.id === workspaceTask?.id)
    ?? (recoveredWorkbench?.id === workspaceTask?.id ? recoveredWorkbench : undefined);
  useEffect(() => {
    if (!loaded || !online || !workspaceTask || taskWorkbench) return;
    let active = true;
    void call<WorkbenchSnapshot>("workbench.get", { id: workspaceTask.id })
      .then(snapshot => { if (active) setRecoveredWorkbench(snapshot); })
      .catch(() => { /* a stale selection attaches no task context */ });
    return () => { active = false; };
  }, [loaded, online, workspaceTask, taskWorkbench]);
  const rootWorkspace: RootWorkspace | null = analysisView && taskWorkbench
    ? { kind: "analysis", snapshot: taskWorkbench } : null;
  const inlineRows = Boolean(rootWorkspace && inlineRowsFor === rootWorkspace.snapshot.id);
  const rawVisible = inlineRows || Boolean(rootWorkspace && workbenchId === rootWorkspace.snapshot.id);
  useEffect(() => {
    if (!rootWorkspace || !previewLayout.narrow || workbenchId !== rootWorkspace.snapshot.id) return;
    setInlineRowsFor(rootWorkspace.snapshot.id);
    sideSurface.closeVisible?.();
  }, [rootWorkspace?.snapshot.id, previewLayout.narrow, workbenchId, sideSurface.closeVisible]);

  function exitAnalysisView() {
    workspaceTaskRevision.current++;
    setAnalysisView(false);
    setInlineRowsFor(undefined);
    if (workbenchId) sideSurface.closeVisible?.();
    requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
  }
  function inspectRaw() {
    if (!rootWorkspace) return;
    if (inlineRows) setInlineRowsFor(undefined);
    else if (workbenchId === rootWorkspace.snapshot.id) sideSurface.closeVisible?.();
    else if (previewLayout.narrow) setInlineRowsFor(rootWorkspace.snapshot.id);
    else openWorkbench(rootWorkspace.snapshot.id);
  }
  const workspaceProgress: WorkspaceProgress[] = [
    ...(taskWorkbench?.phase === "loading" ? [{
      key: `analysis-${taskWorkbench.id}`, title: "数据分析",
      detail: `已取回 ${Object.keys(taskWorkbench.series).length} / ${taskWorkbench.countries.length} 个序列`,
    }] : []),
    ...(data.streams ?? []).flatMap(stream => {
      const question = data.messages.find(message => message.id === stream.question);
      if (stream.run === undefined || !question) return [];
      const detail = stream.stage === "waiting_model" ? "等待模型" : "执行中";
      return [{ key: `run-${stream.question}`, title: question.body, detail }];
    }),
  ];
  const showWorkspaceProgress = panel === "对话" && loaded && online && !decisionPending
    && anchor === null && !data.newer && previewLayout.layout !== "focus" && workspaceProgress.length > 0;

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
  const pageEnd = useRef<number | null>(null);
  const windowStart = useRef(0);
  const retrying = useRef(new Set<number>());
  const keepHistory = useRef(false);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    const seen = stream.revision;
    const value = await call<TimelineData>("timeline", { at: pageEnd.current });
    const updated = new Map<number, ChatMessage>();
    if (keepHistory.current) {
      const start = value.messages[0]?.id ?? 0;
      // 最新页之外仍可有正在重试的原提问；各自读对应页，不能覆盖别的流。
      const olderPages = await Promise.all(Array.from(retrying.current)
        .filter(question => question < start)
        .map(async question => ({ question, page: await call<TimelineData>("timeline", { at: question }) })));
      for (const { question, page } of olderPages) {
        const message = page.messages.find(m => m.id === question);
        if (message) updated.set(question, message);
        const frame = page.streams?.find(item => item.question === question);
        if (frame) value.streams = [...(value.streams ?? []), frame];
      }
    }
    if (id !== sequence.current) return;
    if (preview.current && !followTail.current)
      restoreScroll.current =
        readAnchor(thread.current) ?? restoreScroll.current;
    preview.current = false;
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
    const value = await call<SettingsData>("settings");
    saveCachedSettings(value);
    setSettings(value);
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
      void readSettings().catch((e) => setNotice(errorText(e)));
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
            enqueue(next);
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
          setNotice("本地核心已断开。");
        }
      }),
      listen<{ message: number; item: string | null }>("open-reminder", (e) => {
        if (active) {
          invalidatePresentation();
          restoreScroll.current = null;
          setPanel("对话");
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
          setNotice("请从云仪桌面程序连接本地核心。");
        }
      });
    return () => {
      active = false;
      clearTimeout(redraw);
      subs.forEach((s) => void s.then((unsub) => unsub()).catch(() => {}));
    };
  }, [connect, enqueue, invalidatePresentation, refresh, stream]);
  const anchorVisible =
    anchor !== null && data.messages.some((m) => m.id === anchor);
  useEffect(() => {
    if (!anchorVisible || panel !== "对话") {
      positionedAnchor.current = null;
      return;
    }
    if (previewLayout.layout === "focus" || positionedAnchor.current === anchor) return;
    positionedAnchor.current = anchor;
    document.getElementById("msg-" + anchor)?.scrollIntoView({ block: "center" });
  }, [anchor, anchorVisible, panel, previewLayout.layout]);
  const lastMessage = data.messages.at(-1);
  const followOutput = useCallback(() => {
    if (
      panel === "对话" &&
      anchor === null &&
      followTail.current &&
      thread.current &&
      !thread.current.closest("[hidden]")
    )
      thread.current.scrollTop = thread.current.scrollHeight;
  }, [anchor, panel]);
  useLayoutEffect(() => {
    if (panel !== "对话" || previewLayout.layout === "focus" || !thread.current) return;
    const saved = restoreScroll.current;
    restoreScroll.current = null;
    if (!saved || !restoreReadingAnchor(thread.current, saved)) followOutput();
  }, [data.messages, lastMessage?.status, followOutput, panel, previewLayout.layout, previewLayout.splitRatio]);

  async function addImages(files: File[]) {
    const images = files.filter((file) => file.type.startsWith("image/"));
    if (!images.length) return;
    if (drafts.length + images.length > 4) {
      setNotice("一次最多发送 4 张图片。");
      return;
    }
    const accepted = images.filter((file) => file.size <= MAX_IMAGE_BYTES);
    if (accepted.length < images.length) setNotice("单张图片须小于 12 MB。");
    try {
      const next = await Promise.all(accepted.map(readImage));
      setDrafts((current) => [...current, ...next].slice(0, 4));
    } catch (error) {
      setNotice(errorText(error));
    }
  }
  function openSettings() {
    sideSurface.clear();
    setSettingsOpened(true);
    setPanel("设置");
  }
  function backToChat() {
    setPanel("对话");
    requestAnimationFrame(() => settingsEntry.current?.focus());
  }
  function changeAppearance(next: Appearance) {
    saveAppearance(next);
    setAppearance(next);
  }

  function locate(id: number) {
    if (analysisView) exitAnalysisView();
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
      const older = await call<TimelineData>("timeline", { at: first.id - 1 });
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
        const updated = await call<TimelineData>("timeline", { at: changedId });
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
    try {
      await call("chat.stop", { question });
      await refresh();
    } catch (e) {
      setNotice(errorText(e));
    }
  }, [refresh]);
  async function retry(question: number) {
    if (retrying.current.has(question)) return;
    invalidatePresentation();
    const at = pageEnd.current;
    const submission = latestSubmission.current;
    const oldPage = at !== null || question < windowStart.current;
    retrying.current.add(question);
    try {
      const result = await call<{ reply_id?: number }>("chat.retry", { id: question });
      if (result.reply_id && oldPage && pageEnd.current === at && latestSubmission.current === submission) {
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
    }
  }
  function submit() {
    if (!drafts.length && !modals.length && taskBoardIntent(input)) {
      setInput("");
      setHistoryQuery(null);
      setTasksOpen(true);
      return;
    }
    const historicalQuery = !drafts.length ? historicalIntent(input) : undefined;
    if (historicalQuery !== undefined && !decisionPending) {
      setInput("");
      setHistoryQuery(historicalQuery);
      return;
    }
    if (!online || activeAction.current || (!input.trim() && !drafts.length)) return;
    followTail.current = true;
    if (pageEnd.current !== null) keepHistory.current = false;
    pageEnd.current = null;
    setAnchor(null);
    const text = input.trim() || "请看这张图片。";
    const sending = drafts;
    const ticket = invalidatePresentation();
    const submission = ++latestSubmission.current;
    const taskRevision = workspaceTaskRevision.current;
    // An explicit message/component reference wins over ambient analysis context.
    const selectedTask = !focus && !panelFocus && !sending.length ? taskWorkbench?.id : undefined;
    setInput("");
    setDrafts([]);
    setFocus(null);
    setPanelFocus(null);
    setInFlight(count => count + 1);
    setNotice("");
    editor.current?.focus();
    void call<ChatSendResult>("chat.send", {
      text,
      reference: focus,
      ...(selectedTask ? { workbench_id: selectedTask } : {}),
      ...(panelFocus ? { focus: panelFocus } : {}),
      ...(sending.length ? {
        attachments: sending.map(({ name, media_type, content_base64 }) => ({ name, media_type, content_base64 })),
      } : {}),
    }).catch(error => {
      // 早发的失败不能把新问题已经清空的编辑器恢复成旧草稿。
      if (latestSubmission.current === submission) {
        setInput(draft => draft || input);
        setDrafts(current => current.length ? current : sending);
      }
      throw error;
    }).then(async result => {
      const snapshot = await refresh();
      if (result.presentation && latestSubmission.current === submission)
        presentPanel(ticket, result, snapshot ?? await refresh());
      if (latestSubmission.current !== submission || workspaceTaskRevision.current !== taskRevision) return;
      if (result.workbench && result.workbench !== selectedTask) {
        if (workbenchId && workbenchId !== result.workbench) sideSurface.closeVisible?.();
        focusWorkspaceTask({ kind: "analysis", id: result.workbench });
        setInlineRowsFor(undefined);
        setAnalysisView(true);
      } else if (!result.workbench && analysisView) {
        // An ordinary answer must stay visible without discarding the saved analysis.
        exitAnalysisView();
      }
    }).catch(error => setNotice(errorText(error)))
      .finally(() => setInFlight(count => count - 1));
  }
  async function revealWorkbench(id: number) {
    focusWorkspaceTask({ kind: "analysis", id });
    if (workbenchId && workbenchId !== id) sideSurface.closeVisible?.();
    setInlineRowsFor(undefined);
    setAnalysisView(true);
    if (data.workbenches?.some(bench => bench.id === id)) return;
    try { setRecoveredWorkbench(await call<WorkbenchSnapshot>("workbench.get", { id })); }
    catch (error) { setNotice(errorText(error)); }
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
  function chooseSuggestion(draft: string) {
    if (input || drafts.length || focus || panelFocus || !online || activeAction.current) return;
    setInput(draft);
    editor.current?.focus();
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
  function messageSurfaces(message: number) {
    const attached = byMessage.get(message) ?? [];
    const runs = new Set(attached.filter((surface) => surface.kind === "run").map(runNumber));
    function slot(surface: Surface, children?: ReactNode) {
      return (
        <SurfaceSlot
          key={surface.id}
          surface={surface}
          busy={busy}
          act={(action, extra) => act(surface, action, extra)}
          onOpen={() => openModal(surface)}
          error={surfaceError?.id === surface.id ? surfaceError.text : undefined}
        >
          {children}
        </SurfaceSlot>
      );
    }
    return attached.map((surface) => {
      if (surface.kind === "run") {
        const run = runNumber(surface);
        return slot(surface, attached.filter(
          (item) => item.kind !== "run" && item.run === run && item.phase === "pending",
        ).map((item) => slot(item)));
      }
      if (surface.phase === "pending" && surface.run !== undefined && runs.has(surface.run)) return null;
      return slot(surface);
    });
  }
  const messages = useMemo(() => withPendingReplies(data.messages), [data.messages]);
  const [visiblePending, setVisiblePending] = useState<ReadonlySet<string>>(new Set());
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
  }, [data.surfaces, messages, panel]);

  useEffect(() => {
    if (pendingDestination === null || panel !== "对话") return;
    const destination = document.getElementById("pending-" + pendingDestination);
    if (!destination) return;
    destination.scrollIntoView({ block: "center" });
    destination.focus({ preventScroll: true });
    setPendingDestination(null);
  }, [pendingDestination, data.surfaces, messages, panel]);

  const waiting = (data.surfaces ?? []).filter(
    (surface) => surface.kind !== "run" && surface.phase === "pending"
      && surface.actions.length > 0 && !visiblePending.has(surface.id),
  );
  const welcome = loaded && online && messages.length === 0 && !data.older && !data.newer
    && !(data.streams?.length) && !sendingQuestion && !data.tasks.length && !(data.surfaces?.length);

  const nativeCaption = isTauri();
  return (
    <WorkspaceLayout
      className="layout"
      root={layoutRoot} thread={thread} editor={editor} followTail={followTail}
      showDiscovery={sideSurface.discoveryVisible && !showWorkspaceProgress} rightLayout={previewLayout.layout}
      showProgress={showWorkspaceProgress}
      dialogOpen={online && modals.length > 0}
      style={previewLayout.style}
      data-preview-dragging={previewLayout.dragging || undefined}
      data-connection={connection}
    >
      <CopyContextMenu />
      <header className="toolbar" data-native-caption={nativeCaption || undefined} ref={toolbar}>
        {!nativeCaption && <div className="brand"><BrandMark />云仪</div>}
        {rootWorkspace && panel === "对话" && <WorkspaceObjective key={rootWorkspace.snapshot.id} workspace={rootWorkspace} />}
        {panel === "对话" ? <div className="toolbar-actions">
          <IconButton className="toolbar-icon" icon="history" label="打开历史" title="历史记录" disabled={decisionPending}
            onClick={() => { setTasksOpen(false); setHistoryQuery(""); }} />
          <IconButton className="toolbar-icon" icon="tasks" label="打开任务面板" title="任务面板"
            onClick={() => { setHistoryQuery(null); setTasksOpen(true); }} />
          {rootWorkspace && <Button variant="quiet" className="workspace-root-exit" onClick={exitAnalysisView}>返回对话</Button>}
          <Button variant="quiet" className="toolbar-icon" ref={settingsEntry} onClick={openSettings} aria-label="设置" title="设置">
            <Icon name="settings" size="toolbar" />
          </Button>
        </div> : <Button variant="quiet" className="toolbar-back" onClick={backToChat}>
          <Icon name="back" size="toolbar" />返回对话
        </Button>}
      </header>
      <main id="chat-pane" className="chat-view" data-welcome={welcome || undefined}
        data-workspace-layout={rootWorkspace?.kind}
        aria-label={rootWorkspace ? "工作空间" : "对话"} hidden={panel !== "对话" || previewLayout.layout === "focus"}>
        {rootWorkspace && <WorkspaceRoot workspace={rootWorkspace} update={updateWorkbench}
          rawVisible={rawVisible} inlineRows={inlineRows} onInspectRows={inspectRaw} />}
        <PanelFocusContext.Provider value={setPanelFocus}>
          <PanelExpandContext.Provider value={sideSurface.panelPreview}>
          <ActiveResourcePreview.Provider value={sideSurface.resourcePreview}>
          <section
            className="thread" hidden={welcome || Boolean(rootWorkspace)}
            aria-label="连续对话"
            ref={thread}
            onScroll={(event) => {
              const el = event.currentTarget;
              followTail.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 60;
            }}
          >
          {data.older && (
            <button disabled={loadingEarlier} onClick={loadEarlier}>
              更早的记录
            </button>
          )}
          {data.newer && (
            <button onClick={() => page(null)}>返回最新记录</button>
          )}
          {messages.map((m) => (
            <article
              key={
                m.role === "云仪" && m.reply_to ? "reply-" + m.reply_to : m.id
              }
              id={m.id < 0 ? "reply-in-progress-" + m.reply_to : "msg-" + m.id}
              data-author={m.role === "用户" ? "user" : "assistant"}
              data-status={m.status}
              className={anchor === m.id ? "highlight" : ""}
            >
              <div className="meta">
                {m.role !== "用户" && <BrandMark />}
                {m.role !== "用户" && <b>{m.role}</b>}
                {m.detail.classroom && <small>课堂演练</small>}
                {m.item && <span>{m.item}</span>}
                <time dateTime={m.created} tabIndex={m.role === "用户" ? 0 : undefined}>{localTime(m.created)}</time>
                {(m.status === "回答中断" || m.status === "已停止") && <small>{m.status}</small>}
              </div>
              <MessageContent
                message={m}
                stream={stream}
                onGrow={followOutput}
                visible={panel === "对话"}
                resources={m.resources}
                onOpen={sideSurface.openResource}
                onStop={stopReply}
              />
              {m.role !== "云仪" && <MessageResources
                resources={m.resources}
                body={m.body}
                onOpen={sideSurface.openResource}
              />}
              {m.detail.workbench && <Button variant="quiet" data-preview-trigger={`workbench-${m.detail.workbench}`}
                onClick={() => void revealWorkbench(m.detail.workbench!)}>打开数据工作台</Button>}
              {m.detail.chart && (
                <Suspense fallback={<p>正在加载图表…</p>}>
                  <DailyChart chart={m.detail.chart} />
                </Suspense>
              )}
              {m.status === "失败" && (
                <p>
                  <span>{m.detail.error}</span>{" "}
                  <button disabled={busy} onClick={() => void retry(m.id)}>
                    重试
                  </button>
                </p>
              )}
              {m.detail.source && <p>来源：{m.detail.source}</p>}
              {(data.background ?? []).filter((task) => task.source === m.id).map((task) => (
                <div className="feedback" key={task.id}>
                  <p>{task.name} · {task.blocked ? "等待授权" : task.error ?? task.state}
                    {task.due && ` · 下次 ${new Date(task.due).toLocaleString()}`}
                  </p>
                  {([
                    ["run", "立即运行"],
                    [task.state === "启用" ? "pause" : "resume", task.state === "启用" ? "暂停" : "恢复"],
                    ["stop", "停止"],
                  ] as const).map(([action, label]) => (
                    <button key={action} disabled={busy || (action === "run" && task.blocked)}
                      onClick={() => void run(() => call("background.action", {
                        id: task.id, action, revision: task.revision,
                      }), m.id)}>
                      {label}
                    </button>
                  ))}
                </div>
              ))}
              {((m.role === "用户" || m.role === "云仪") && m.status !== "生成中" && m.body.trim()) && (
                <MessageCopy author={m.role === "用户" ? "user" : "assistant"} />
              )}
              {messageSurfaces(m.id)}
            </article>
          ))}
          {data.tasks.map((t) => (
            <WorkDirectory key={t.id} task={t} run={run} />
          ))}
          {(byMessage.get(null) ?? []).map((surface) => (
            <SurfaceSlot key={surface.id} surface={surface} busy={busy}
              act={(action, extra) => act(surface, action, extra)}
              onOpen={() => openModal(surface)} />
          ))}
          </section>
          </ActiveResourcePreview.Provider>
          </PanelExpandContext.Provider>
        </PanelFocusContext.Provider>
        {(notice || connection === "offline") && (
          <div className="chat-notice" role="status">
            <span>{notice || "暂时无法连接云仪。"}</span>
            {connection === "offline" && (
              <button className="quiet" onClick={() => void connect(true)}>
                重新连接
              </button>
            )}
            {notice && <button type="button" className="quiet" onClick={() => setNotice("")}>关闭提示</button>}
          </div>
        )}
        {online && <span className="sr-only">本地核心已连接</span>}
        {waiting.length > 0 && (
          <details className="surface-notice">
            <summary>{waiting.length} 项等待你的确认</summary>
            <ul>
              {waiting.map((surface) => (
                <li key={surface.id}>
                  <button type="button" onClick={(event) => {
                    if (surface.message !== null) locate(surface.message);
                    setPendingDestination(surface.id);
                    event.currentTarget.closest("details")?.removeAttribute("open");
                  }}>
                    {surface.payload.label || surface.payload.target
                      || data.messages.find((message) => message.id === surface.message)?.body
                      || surface.payload.tool_name || surface.state}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="conversation-entry">
        {welcome && <div className="welcome-copy">
          <span className="welcome-mark"><BrandMark /></span>
          <h1>今天想做什么？</h1>
          <p>从一个问题开始，也可以交给云仪一件要跟进的事。</p>
        </div>}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {drafts.length > 0 && (
            <div className="attachment-drafts" aria-label="待发送的图片">
              {drafts.map((draft, index) => (
                <div className="attachment-draft" key={`${draft.name}-${index}`}>
                  <img src={draft.preview} alt={draft.name} />
                  <IconButton compact variant="default" icon="close"
                    label={`移除 ${draft.name}`}
                    onClick={() =>
                      setDrafts((current) => current.filter((_, i) => i !== index))
                    }
                  />
                </div>
              ))}
            </div>
          )}
          {(focus || panelFocus || (taskWorkbench && !rootWorkspace)) && (
            <div className="references">
              {taskWorkbench && !rootWorkspace && !focus && !panelFocus && (
                <button type="button" className="reference" aria-label="退出当前分析"
                  onClick={() => { exitAnalysisView(); focusWorkspaceTask(null); }}>当前分析 · {taskWorkbench.metric === "gni" ? "人均国民总收入" : "人均 GDP"} ×</button>
              )}
              {focus && (
                <button
                  className="reference"
                  type="button"
                  onClick={() => setFocus(null)}
                >
                  {focus} ×
                </button>
              )}
              {panelFocus && (
                <button
                  className="reference panel-focus"
                  type="button"
                  onClick={() => setPanelFocus(null)}
                  aria-label="移除界面焦点"
                >
                  界面：{panelFocus.label} ×
                </button>
              )}
            </div>
          )}
          <input
            ref={filePicker}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void addImages(files);
            }}
          />
          <IconButton className="attach-image" icon="add" label="添加图片"
            disabled={!online || busy || drafts.length >= 4}
            onClick={() => filePicker.current?.click()}
          />
          <Textarea variant="composer"
            ref={editor}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);
              if (files.some((file) => file.type.startsWith("image/"))) {
                event.preventDefault();
                void addImages(files);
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
            maxLength={12000}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={rootWorkspace ? "继续调整这项分析…" : "给云仪发消息…"}
          />
          <IconButton variant="primary" icon="up" label="发送" type="submit"
            disabled={busy || (!online && (drafts.length > 0 || (decisionPending || historicalIntent(input) === undefined) && (modals.length > 0 || !taskBoardIntent(input)))) || (!input.trim() && !drafts.length)}
          />
        </form>
        </div>
      </main>
      <WorkspaceSurfaces host={sideSurface} enabled={panel === "对话" && !modals.length}
        workbench={workbench}
        progress={showWorkspaceProgress ? workspaceProgress : []}
        discovery={{
        draftBlocked: Boolean(input || drafts.length || focus || panelFocus),
        busy,
        onChoose: chooseSuggestion,
        onDismiss: id => void run(() => call("discovery.dismiss", id === undefined ? { all: true } : { id })),
      }} />
      {settingsOpened && (
        <Suspense fallback={<div className="preferences-loading" />}>
          <Preferences
            open={panel === "设置"}
            appearance={appearance}
            changeAppearance={changeAppearance}
            settings={settings}
            refresh={readSettings}
            offline={connection !== "ready"}
            retry={() => void connect(true)}
            onClose={backToChat}
          />
        </Suspense>
      )}
      {tasksOpen && !modals.length && <WorkspaceTasks online={online}
        onReconnect={() => void connect(true)} onClose={() => setTasksOpen(false)}
        onReply={question => { setTasksOpen(false); locate(question); }}
        onAnalysis={id => { setTasksOpen(false); void revealWorkbench(id); }} />}
      {historyQuery !== null && !decisionPending && <WorkspaceHistory
        initial={historyQuery} onClose={() => setHistoryQuery(null)}
        onResume={id => { setHistoryQuery(null); void revealWorkbench(id); }}
        onResource={resource => { setHistoryQuery(null); sideSurface.openResource(resource); }} />}
      {online && modals.length > 0 && (
        <ModalHost
          surface={modals[0]}
          busy={busy}
          act={(action, extra) => act(modals[0], action, extra)}
          onClose={closeModal}
          error={surfaceError?.id === modals[0].id ? surfaceError.text : undefined}
        />
      )}
    </WorkspaceLayout>
  );
}
