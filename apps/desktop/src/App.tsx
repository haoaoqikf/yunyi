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
import { invoke } from "@tauri-apps/api/core";
import {
  call,
  errorText,
  validEnvelope,
  type TimelineData,
  type SettingsData,
  type Task,
  type ChatMessage,
  type ReplySnapshot,
  type Activity,
  type Surface,
  type PanelFocus,
  type Panel,
  type ResourceReference,
} from "./client";
import { contextualSuggestions, ConversationSuggestions, STARTER_SUGGESTIONS } from "./ConversationSuggestions";
import { CopyContextMenu, MessageCopy } from "./ClipboardActions";
import { ProjectDiscovery } from "./ProjectDiscovery";
import { SurfaceSlot } from "./SurfaceHost";
import { runNumber } from "./RunSurface";
import { ModalHost } from "./ModalHost";
import { PanelFocusContext } from "./panel/focus";
import { indexSurfaces, mergeSnapshot, mergeSurface, retainHistorySurfaces } from "./surfaceState";
import { readCachedSettings, saveCachedSettings } from "./settingsCache";
import { readAppearance, saveAppearance, syncNativeTitlebar, type Appearance } from "./appearance";
import {
  MessageContent,
  ReplyStream,
  withPendingReplies,
} from "./StreamingReply";
import { MessageResources, ActiveResourcePreview } from "./Resources";
import { resourceKey } from "./resource";
import { PanelSidePane, ResourcePanel } from "./ResourcePanel";
import { PanelExpandContext, panelKey, type PanelPreview } from "./panel/expand";
import { usePreviewLayout } from "./previewLayout";
import { Button } from "./design-system/components/Button";
import { IconButton } from "./design-system/components/IconButton";
import { Textarea } from "./design-system/components/Textarea";
import { Icon } from "./design-system/icons/Icon";
import { DesktopConversation, useDesktopQuestion } from "./openui/DesktopConversation";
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

function scrollAnchor(thread: HTMLElement | null) {
  if (!thread) return null;
  const top = thread.getBoundingClientRect().top;
  const node = [
    ...thread.querySelectorAll<HTMLElement>('article[id^="msg-"]'),
  ].find((message) => message.getBoundingClientRect().bottom > top);
  return node
    ? { id: node.id, offset: node.getBoundingClientRect().top - top }
    : null;
}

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
  return <DesktopConversation><DesktopApp /></DesktopConversation>;
}

function DesktopApp() {
  const { send: sendQuestion, sending: sendingQuestion } = useDesktopQuestion();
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
  const [openResource, setOpenResource] = useState<ResourceReference | null>(null);
  const [openPanel, setOpenPanel] = useState<PanelPreview | null>(null);
  const resourceOpener = useRef<HTMLElement | null>(null);
  const returnFromPreview = useRef(false);
  const previewSource = useRef<string | undefined>(undefined);
  const beforePreview = useRef<ReturnType<typeof scrollAnchor>>(null);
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
  const thread = useRef<HTMLElement>(null);
  const layoutRoot = useRef<HTMLDivElement>(null);
  const settingsEntry = useRef<HTMLButtonElement>(null);
  const restoreScroll = useRef<ReturnType<typeof scrollAnchor>>(null);
  const followTail = useRef(true);
  const capturePreviewAnchor = useCallback(() => {
    // 独占预览期间对话已隐藏，保留进入前的锚点，不写入不可测量的位置。
    if (thread.current && !thread.current.closest("[hidden]")) {
      restoreScroll.current = scrollAnchor(thread.current) ?? restoreScroll.current;
    }
  }, []);
  const previewLayout = usePreviewLayout(layoutRoot, Boolean(openResource || openPanel), capturePreviewAnchor);

  const editor = useRef<HTMLTextAreaElement>(null);
  const sequence = useRef(0);
  const pageEnd = useRef<number | null>(null);
  const windowStart = useRef(0);
  const retrying = useRef<number | null>(null);
  const keepHistory = useRef(false);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    const seen = stream.seq;
    const value = await call<TimelineData>("timeline", { at: pageEnd.current });
    const retryId = retrying.current;
    let updated: ChatMessage | undefined;
    if (
      retryId &&
      keepHistory.current &&
      retryId < (value.messages[0]?.id ?? 0)
    ) {
      // 已展开的前页仍在屏幕上，当前窗口的更新不包含其中正在重试的问题。
      const older = await call<TimelineData>("timeline", { at: retryId });
      updated = older.messages.find((m) => m.id === retryId);
      if (older.streaming) value.streaming = older.streaming;
    }
    if (id !== sequence.current) return;
    if (preview.current && !followTail.current)
      restoreScroll.current =
        scrollAnchor(thread.current) ?? restoreScroll.current;
    preview.current = false;
    authority.current = true;
    setLoaded(true);
    windowStart.current = value.messages[0]?.id ?? 0;
    stream.reconcile(
      updated ? { ...value, messages: [updated, ...value.messages] } : value,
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
          ...history.map((m) => (updated && m.id === updated.id ? updated : m)),
          ...merged.messages,
        ],
      };
    });
  }, [stream]);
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
          connectSequence.current++;
          stream.reset();
          setConnection("offline");
          setNotice("本地核心已断开。");
        }
      }),
      listen<{ message: number; item: string | null }>("open-reminder", (e) => {
        if (active) {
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
  }, [connect, refresh, stream]);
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
    const node = saved && document.getElementById(saved.id);
    if (node) {
      thread.current.scrollTop +=
        node.getBoundingClientRect().top -
        thread.current.getBoundingClientRect().top -
        saved.offset;
    } else {
      followOutput();
    }
    if (previewLayout.layout === "closed" && returnFromPreview.current) {
      returnFromPreview.current = false;
      const opener = resourceOpener.current;
      resourceOpener.current = null;
      const target = previewSource.current;
      const triggers = thread.current?.querySelectorAll<HTMLElement>("[data-preview-trigger]");
      const restored = target && triggers && Array.from(triggers).find((item) => item.dataset.previewTrigger === target);
      previewSource.current = undefined;
      (opener?.isConnected ? opener : restored || editor.current)?.focus({ preventScroll: true });
    }
  }, [data.messages, lastMessage?.status, followOutput, panel, previewLayout.layout, previewLayout.splitRatio]);

  const savePreviewOrigin = useCallback((key: string) => {
    if (!openPanel && !openResource) beforePreview.current = scrollAnchor(thread.current);
    const active = document.activeElement;
    const fromChat = active instanceof HTMLElement && Boolean(active.closest(".chat-view"));
    if (fromChat || !openPanel && !openResource) {
      previewSource.current = key;
      resourceOpener.current = fromChat ? active : null;
    }
  }, [openPanel, openResource]);
  const openResourcePane = useCallback((resource: ResourceReference, presentation?: "focus") => {
    savePreviewOrigin(resourceKey(resource));
    previewLayout.show(presentation === "focus");
    setOpenPanel(null);
    setOpenResource(resource);
  }, [previewLayout.show, savePreviewOrigin]);
  const openPanelPane = useCallback((part: Panel, messageId: number, block?: number) => {
    if (messageId <= 0) return;
    savePreviewOrigin(panelKey(messageId, part.title, block));
    previewLayout.show();
    setOpenResource(null);
    setOpenPanel({ part, messageId, block });
  }, [previewLayout.show, savePreviewOrigin]);
  const closeSidePane = useCallback(() => {
    capturePreviewAnchor();
    restoreScroll.current = beforePreview.current ?? restoreScroll.current;
    beforePreview.current = null;
    returnFromPreview.current = true;
    setOpenResource(null);
    setOpenPanel(null);
  }, [capturePreviewAnchor]);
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
    setOpenResource(null);
    setOpenPanel(null);
    capturePreviewAnchor();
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
    restoreScroll.current = null;
    setPanel("对话");
    setAnchor(id);
    if (!data.messages.some((m) => m.id === id)) page(id);
  }
  async function loadEarlier() {
    const first = data.messages[0];
    if (!first || loadingEarlier) return;
    const at = pageEnd.current;
    keepHistory.current = true;
    followTail.current = false;
    setAnchor(null);
    setLoadingEarlier(true);
    try {
      const older = await call<TimelineData>("timeline", { at: first.id - 1 });
      if (pageEnd.current !== at || !keepHistory.current) return;
      restoreScroll.current = scrollAnchor(thread.current);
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
      await refresh();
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
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      activeAction.current = false;
      setBusy(false);
    }
  }
  const stopReply = useCallback(async (run: number) => {
    try {
      await call("agent.cancel", { run });
      await refresh();
    } catch (e) {
      setNotice(errorText(e));
    }
  }, [refresh]);
  async function retry(question: number) {
    const at = pageEnd.current;
    const oldPage = at !== null || question < windowStart.current;
    retrying.current = question;
    try {
      await run(async () => {
        const result = await call<{ reply_id?: number }>("chat.retry", {
          id: question,
        });
        if (result.reply_id && oldPage && pageEnd.current === at) {
          if (at !== null) {
            keepHistory.current = false;
            pageEnd.current = result.reply_id;
          }
          setAnchor(result.reply_id);
        }
      });
    } finally {
      retrying.current = null;
    }
  }
  function submit() {
    if (!online || sendingQuestion || activeAction.current || (!input.trim() && !drafts.length)) return;
    followTail.current = true;
    if (pageEnd.current !== null) keepHistory.current = false;
    pageEnd.current = null;
    setAnchor(null);
    const text = input.trim() || "请看这张图片。";
    const sending = drafts;
    setInput("");
    setDrafts([]);
    editor.current?.focus();
    void run(async () => {
      try {
        await sendQuestion({
          text,
          reference: focus,
          ...(panelFocus ? { focus: panelFocus } : {}),
          ...(sending.length
            ? {
                attachments: sending.map(({ name, media_type, content_base64 }) => ({
                  name,
                  media_type,
                  content_base64,
                })),
              }
            : {}),
        });
      } catch (e) {
        setInput((draft) => draft || input);
        setDrafts((current) => (current.length ? current : sending));
        throw e;
      }
      setFocus((current) => (current === focus ? null : current));
      setPanelFocus(null);
    });
  }
  function chooseSuggestion(draft: string) {
    if (input || drafts.length || !online || activeAction.current) return;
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
      setModals((current) => {
        if (!current.some((item) => item.id === result.surface.id)) return current;
        if (result.surface.phase !== "pending")
          return current.filter((item) => item.id !== result.surface.id);
        return current.map((item) =>
          item.id === result.surface.id ? result.surface : item,
        );
      });
    } catch (e) {
      setSurfaceError({ id: surface.id, text: errorText(e) });
    } finally {
      if (!stopping) {
        activeAction.current = false;
        setBusy(false);
      }
    }
  }
  function enqueue(surface: Surface) {
    // 只剩仍可操作的弹窗实例；已关闭过的实例不会因为后续变化再次弹出。
    if (surface.container !== "modal" || surface.phase !== "pending") return;
    if (dismissed.current.has(surface.id)) return;
    setModals((current) =>
      current.some((item) => item.id === surface.id)
        ? current.map((item) => (item.id === surface.id ? surface : item))
        : [...current, surface],
    );
  }
  function openModal(surface: Surface) {
    dismissed.current.delete(surface.id);
    setModals((current) =>
      current.some((item) => item.id === surface.id) ? current : [...current, surface],
    );
  }
  function closeModal() {
    const [closed, ...remaining] = modals;
    if (!closed) return;
    dismissed.current.add(closed.id);
    setModals((current) => current.filter((item) => item.id !== closed.id));
    if (!remaining.length) requestAnimationFrame(() => {
      const trigger = document.getElementById("surface-open-" + closed.id);
      (trigger ?? editor.current)?.focus();
    });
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
  const showSuggestions = loaded && online && !busy && !input && !drafts.length
    && !focus && !panelFocus && !openResource && !openPanel && !modals.length
    && panel === "对话" && anchor === null && !data.newer && !data.streaming
    && !messages.some((message) => message.status === "生成中")
    && !(data.surfaces ?? []).some((surface) => surface.phase === "pending" && surface.actions.length > 0);
  const suggestions = showSuggestions ? contextualSuggestions(data, lastMessage) : [];
  const welcome = loaded && online && messages.length === 0 && !data.older && !data.newer
    && !data.streaming && !sendingQuestion && !data.tasks.length && !(data.surfaces?.length);
  const panelPreview = useMemo(() => ({open: openPanel, show: openPanelPane}), [openPanel, openPanelPane]);

  return (
    <div
      className="layout"
      ref={layoutRoot}
      style={previewLayout.style}
      data-preview-layout={previewLayout.layout}
      data-preview-dragging={previewLayout.dragging || undefined}
      data-connection={connection}
    >
      <CopyContextMenu />
      <header className="toolbar" ref={toolbar}>
        <div className="brand">
          <span className="brand-mark"><Icon name="cloud" size="brand" /></span>
          <span>云仪</span>
        </div>
        {panel === "对话" ? <div className="toolbar-actions">
            {loaded && <ProjectDiscovery data={data.discovery}
            ambient={showSuggestions && Boolean(data.messages.length)}
            draftBlocked={Boolean(input || drafts.length)}
            busy={!online || busy}
            blockedBySurface={modals.length > 0 || waiting.length > 0}
            onChoose={chooseSuggestion}
            run={run}
          />}
          <Button variant="quiet" className="toolbar-icon" ref={settingsEntry} onClick={openSettings} aria-label="设置" title="设置">
            <Icon name="settings" size="toolbar" />
          </Button>
        </div> : <Button variant="quiet" className="toolbar-back" onClick={backToChat}>
          <Icon name="back" size="toolbar" />返回对话
        </Button>}
      </header>
      <main id="chat-pane" className="chat-view" data-welcome={welcome || undefined} aria-label="对话" hidden={panel !== "对话" || previewLayout.layout === "focus"}>
        <PanelFocusContext.Provider value={setPanelFocus}>
          <PanelExpandContext.Provider value={panelPreview}>
          <ActiveResourcePreview.Provider value={openResource ? resourceKey(openResource) : null}>
          <section
            className="thread" hidden={welcome}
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
                {m.role !== "用户" && <Icon name="cloud" size="brand" />}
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
                onOpen={openResourcePane}
                onStop={stopReply}
              />
              {m.role !== "云仪" && <MessageResources
                resources={m.resources}
                body={m.body}
                onOpen={openResourcePane}
              />}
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
              {(data.background ?? []).filter((task) => task.source === m.id && !data.discovery?.watches.some((watch) => watch.task === task.id)).map((task) => (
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
              {m.id === lastMessage?.id && (
                <ConversationSuggestions items={suggestions} label="建议的下一步" onChoose={chooseSuggestion} />
              )}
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
          <span className="welcome-mark"><Icon name="cloud" size="brand" /></span>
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
          {(focus || panelFocus) && (
            <div className="references">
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
            placeholder="给云仪发消息…"
          />
          <IconButton variant="primary" icon="up" label="发送" type="submit"
            disabled={!online || sendingQuestion || busy || (!input.trim() && !drafts.length)}
          />
        </form>
        {welcome && <div className="starter-suggestions" data-ready={showSuggestions || undefined}>
          {showSuggestions && <ConversationSuggestions items={STARTER_SUGGESTIONS} label="可以试试" onChoose={chooseSuggestion} />}
        </div>}
        </div>
      </main>
      {previewLayout.separator}
      {openResource ? (
        <ResourcePanel
          resource={openResource}
          onClose={closeSidePane}
          previewFocused={previewLayout.layout === "focus"}
          onTogglePreviewFocus={previewLayout.narrow ? undefined : previewLayout.toggle}
        />
      ) : openPanel ? (
        <PanelSidePane
          panel={openPanel.part}
          messageId={openPanel.messageId}
          block={openPanel.block}
          onClose={closeSidePane}
          previewFocused={previewLayout.layout === "focus"}
          onTogglePreviewFocus={previewLayout.narrow ? undefined : previewLayout.toggle}
        />
      ) : null}
      {previewLayout.dragging && <div className="preview-drag-shield" aria-hidden="true" />}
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
      {online && modals.length > 0 && (
        <ModalHost
          surface={modals[0]}
          busy={busy}
          act={(action, extra) => act(modals[0], action, extra)}
          onClose={closeModal}
          error={surfaceError?.id === modals[0].id ? surfaceError.text : undefined}
        />
      )}
    </div>
  );
}
