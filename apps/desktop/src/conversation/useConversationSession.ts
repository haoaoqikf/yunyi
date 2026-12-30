import type { TimelineData, ChatMessage, ReplySnapshot, Activity, Surface } from "../contracts/conversation";
import { latestQuestion } from "../intentPresentation";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, listen, connectionNotice, mobileClient } from "../clientHost";
import { call, errorText, validEnvelope } from "../client";
import { mergeSnapshot, mergeSurface, retainHistorySurfaces } from "../surfaceState";
import { ReplyStream } from "../StreamingReply";
import { readAnchor, type ReadingAnchor } from "../workspace/useWorkspaceSurfaces";
import { useSurfaceQueue } from "./useSurfaceQueue";

const empty: TimelineData = {
  messages: [],
  memories: [],
  items: [],
  tasks: [],
};

export function useConversationSession({
  thread, editor, followTail, restoreScroll, latestSubmission, invalidatePresentation, setNotice, setStandby, openReminder,
}: {
  thread: React.RefObject<HTMLElement | null>;
  editor: React.RefObject<HTMLTextAreaElement | null>;
  followTail: React.RefObject<boolean>;
  restoreScroll: React.RefObject<ReadingAnchor | null>;
  latestSubmission: React.RefObject<number>;
  invalidatePresentation: () => number;
  setNotice: (text: string) => void;
  setStandby: (standby: boolean) => void;
  openReminder: (item: string | null) => void;
}) {
  const [data, setData] = useState(empty);
  const [stream] = useState(() => new ReplyStream());
  const [connection, setConnection] = useState<
    "starting" | "ready" | "offline"
  >("starting");
  const online = connection === "ready";
  const [loaded, setLoaded] = useState(false);
  const authority = useRef(false);
  const preview = useRef(false);
  const connectSequence = useRef(0);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [anchor, setAnchor] = useState<number | null>(null);
  const surfaces = useSurfaceQueue(invalidatePresentation, setData);
  const { enqueue, rememberModal, startupModalVersions, setModals, setBusy, activeAction } = surfaces;
  const sequence = useRef(0);
  const latestObservedQuestion = useRef<number | undefined>(undefined);
  const pageEnd = useRef<number | null>(null);
  const windowStart = useRef(0);
  const retrying = useRef(new Set<number>());
  const [pendingRetries, setPendingRetries] = useState<ReadonlySet<number>>(() => new Set());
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
  }, [enqueue, rememberModal, stream, setStandby, setModals]);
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
          setNotice(connectionNotice(true));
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
          openReminder(e.payload.item);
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
          setNotice(connectionNotice(false));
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
  }, [connect, enqueue, invalidatePresentation, refresh, rememberModal, stream, openReminder]);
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
  return {
    data, stream, loaded, connection, online, connect, refresh, run, retry, pendingRetries,
    page, pageEnd, keepHistory, loadEarlier, loadingEarlier, anchor, setAnchor,
    modals: surfaces.modals, busy: surfaces.busy, activeAction, pendingSurfaceAction: surfaces.pendingSurfaceAction,
    surfaceError: surfaces.surfaceError, act: surfaces.act, openModal: surfaces.openModal, closeModal: surfaces.closeModal,
  };
}
