import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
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
} from "./client";
import { MemoryPanel } from "./MemoryPanel";
import { Settings } from "./Settings";
import {
  MessageContent,
  ReplyStream,
  withPendingReplies,
} from "./StreamingReply";
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  CircleDot,
  Columns3,
  Layers3,
  ListOrdered,
  MessageCircle,
  Settings2,
} from "lucide-react";
const navIcons = { 对话: MessageCircle, 记忆: BookOpen, 设置: Settings2 };
const prompts = [
  {
    icon: ListOrdered,
    label: "拆解一个计划",
    text: "帮我把一周的阅读计划拆成三个可以执行的步骤。",
  },
  {
    icon: Columns3,
    label: "比较两种方案",
    text: "比较晨间和晚间阅读，列出各自的优势和适用场景。",
  },
];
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
export default function App() {
  const [data, setData] = useState(empty);
  const [stream] = useState(() => new ReplyStream());
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [panel, setPanel] = useState("对话");
  useLayoutEffect(() => {
    stream.setViewing(panel === "对话");
  }, [panel, stream]);
  const [focus, setFocus] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState("提问");
  const [number, setNumber] = useState("");
  const [notice, setNotice] = useState("");
  const [online, setOnline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [anchor, setAnchor] = useState<number | null>(null);
  const thread = useRef<HTMLElement>(null);
  const followTail = useRef(true);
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
    windowStart.current = value.messages[0]?.id ?? 0;
    stream.reconcile(
      updated ? { ...value, messages: [updated, ...value.messages] } : value,
      seen,
    );
    setData((current) => {
      const first = value.messages[0];
      // 刷新覆盖最新窗口中的状态，仅保留与该窗口相接的已加载历史。
      if (!keepHistory.current || !first) return value;
      const overlap = current.messages.findIndex(
        (message) => message.id === first.id,
      );
      if (overlap < 0) return value;
      return {
        ...value,
        older: current.older,
        messages: [
          ...current.messages
            .slice(0, overlap)
            .map((m) => (updated && m.id === updated.id ? updated : m)),
          ...value.messages,
        ],
      };
    });
  }, [stream]);
  const readSettings = useCallback(
    async () => setSettings(await call<SettingsData>("settings")),
    [],
  );
  const connect = useCallback(
    async (restart = false) => {
      try {
        if (restart) stream.reset();
        await invoke("reconnect", { restart });
        await call("status");
        await Promise.all([refresh(), readSettings()]);
        setOnline(true);
        setNotice("");
      } catch (e) {
        setOnline(false);
        setNotice(errorText(e));
      }
    },
    [refresh, readSettings, stream],
  );
  useEffect(() => {
    let active = true;
    let redraw: ReturnType<typeof setTimeout> | undefined;
    const subs = [
      listen<{ name: string; data: { text?: string } | ReplySnapshot }>(
        "core-event",
        (e) => {
          if (!active || !validEnvelope(e.payload)) return;
          if (e.payload.name === "chat.stream")
            stream.receive(e.payload.data as ReplySnapshot);
          else if (e.payload.name === "notice" && "text" in e.payload.data)
            setNotice(e.payload.data.text || "");
          else if (e.payload.name !== "ready" && redraw === undefined) {
            redraw = setTimeout(() => {
              redraw = undefined;
              void refresh().catch((e) => setNotice(errorText(e)));
            }, 80);
          }
        },
      ),
      listen("core-offline", () => {
        if (active) {
          stream.reset();
          setOnline(false);
          setNotice("本地核心已断开。");
        }
      }),
      listen<{ message: number; item: string }>("open-reminder", (e) => {
        if (active) {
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
      .catch(() => setNotice("请从云仪桌面程序连接本地核心。"));
    return () => {
      active = false;
      clearTimeout(redraw);
      subs.forEach((s) => void s.then((unsub) => unsub()).catch(() => {}));
    };
  }, [connect, refresh, stream]);
  const anchorVisible =
    anchor !== null && data.messages.some((m) => m.id === anchor);
  useEffect(() => {
    if (anchorVisible && panel === "对话")
      document
        .getElementById("msg-" + anchor)
        ?.scrollIntoView({ block: "center" });
  }, [anchor, anchorVisible, panel]);
  const lastMessage = data.messages.at(-1);
  const followOutput = useCallback(() => {
    if (
      panel === "对话" &&
      anchor === null &&
      followTail.current &&
      thread.current
    )
      thread.current.scrollTop = thread.current.scrollHeight;
  }, [anchor, panel]);
  useEffect(followOutput, [lastMessage?.id, lastMessage?.status, followOutput]);

  function locate(id: number) {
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
      setData((current) =>
        current.messages[0]?.id === first.id
          ? {
              ...current,
              older: older.older,
              messages: [...older.messages, ...current.messages],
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
    keepHistory.current = false;
    followTail.current = at === null;
    if (at === null) setAnchor(null);
    pageEnd.current = at;
    void refresh().catch((e) => setNotice(errorText(e)));
  }
  async function run(action: () => Promise<unknown>, changedId?: number) {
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
      setBusy(false);
    }
  }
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
    if (!online || busy || !input.trim()) return;
    followTail.current = true;
    if (pageEnd.current !== null) keepHistory.current = false;
    pageEnd.current = null;
    setAnchor(null);
    const text = input.trim();
    setInput("");
    editor.current?.focus();
    void run(async () => {
      try {
        if (mode === "关注 PR")
          await call("github.follow", { number: Number(number), reason: text });
        else if (mode === "委托任务")
          await call("task.prepare", { goal: text, item: focus });
        else await call("chat.send", { text, reference: focus });
      } catch (e) {
        setInput((draft) => draft || input);
        throw e;
      }
      setNumber((current) => (current === number ? "" : current));
      setFocus((current) => (current === focus ? null : current));
    });
  }
  const resolved = new Set(
    data.messages
      .filter((m) => m.detail.resolved)
      .map((m) => m.detail.task + "/" + m.detail.resolved),
  );
  return (
    <div className="layout">
      <aside>
        <div className="brand">
          <i className="brand-mark" aria-hidden="true" />
          云仪
        </div>
        <nav>
          {Object.entries(navIcons).map(([p, Icon]) => (
            <button
              key={p}
              aria-current={panel === p ? "page" : undefined}
              onClick={() => {
                setPanel(p);
                if (p === "设置")
                  void readSettings().catch((e) => setNotice(errorText(e)));
              }}
            >
              <Icon size={18} />
              {p}
            </button>
          ))}
        </nav>
        <h2 className="section-label">关注的事项</h2>
        {!data.items.length && <small className="no-items">暂无关注事项</small>}
        {data.items.map((i) => (
          <button
            className="item"
            key={i.id}
            aria-pressed={focus === i.id}
            onClick={() => {
              setPanel("对话");
              setFocus(i.id);
              if (i.last_message) locate(i.last_message);
            }}
          >
            {i.id}
            <small>{i.state}</small>
          </button>
        ))}
        <div className="contours" aria-hidden="true" />
        <footer>
          <span className={online ? "dot online" : "dot"} />
          {online ? "本地核心已连接" : "本地核心未连接"}
        </footer>
      </aside>
      <main className={panel === "对话" ? "chat-view" : "panel-view"}>
        <header>
          <h1>
            {panel === "对话"
              ? "我的对话"
              : panel === "记忆"
                ? "偏好与来源"
                : "应用设置"}
          </h1>
          <div className="header-tools">
            {panel === "对话" && settings && (
              <button className="model-picker" onClick={() => setPanel("设置")}>
                <Layers3 size={15} />
                {settings.default?.model || "配置模型"}
                <ChevronRight size={13} />
              </button>
            )}
            {online && data.items.length > 0 && (
              <button
                disabled={busy}
                onClick={() => run(() => call("github.poll"))}
              >
                立即采集
              </button>
            )}
          </div>
        </header>
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
        {(!online || notice.includes("核心未响应")) && (
          <button onClick={() => connect(true)}>重新连接</button>
        )}
        {panel === "设置" && settings && (
          <Settings data={settings} refresh={readSettings} />
        )}
        {panel === "记忆" && (
          <MemoryPanel
            memories={data.memories}
            item={focus}
            run={run}
            locate={locate}
          />
        )}
        {panel === "对话" && (
          <>
            <section
              className="thread"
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
              {!data.messages.length && (
                <div className="empty">
                  <i className="brand-mark" aria-hidden="true" />
                  <h2>今天想聊些什么？</h2>
                  <div className="suggestions">
                    {prompts.map(({ icon: Icon, label, text }) => (
                      <button
                        key={label}
                        onClick={() => {
                          setMode("提问");
                          setInput(text);
                          editor.current?.focus();
                        }}
                      >
                        <Icon size={17} />
                        {label}
                        <ArrowUpRight size={14} />
                      </button>
                    ))}
                  </div>
                  {settings && !settings.default && (
                    <button onClick={() => setPanel("设置")}>
                      配置问答模型
                    </button>
                  )}
                </div>
              )}
              {withPendingReplies(data.messages).map((m) => (
                <article
                  key={
                    m.role === "云仪" && m.reply_to
                      ? "reply-" + m.reply_to
                      : m.id
                  }
                  id={
                    m.id < 0 ? "reply-in-progress-" + m.reply_to : "msg-" + m.id
                  }
                  data-author={m.role === "用户" ? "user" : "assistant"}
                  className={anchor === m.id ? "highlight" : ""}
                >
                  <div className="meta">
                    {m.role !== "用户" && <CircleDot size={16} />}
                    <b>{m.role}</b>
                    {m.detail.classroom && <small>课堂演练</small>}
                    {m.item && <span>{m.item}</span>}
                    <time>{localTime(m.created)}</time>
                    {m.id < 0 && <small>{m.status}</small>}
                  </div>
                  <MessageContent
                    message={m}
                    stream={stream}
                    onGrow={followOutput}
                  />
                  {m.detail.chart && (
                    <Suspense fallback={<p>正在加载图表…</p>}>
                      <DailyChart chart={m.detail.chart} />
                    </Suspense>
                  )}
                  {!!m.detail.sources?.length && (
                    <details>
                      <summary>回答依据</summary>
                      {m.detail.sources.map((id) => (
                        <button key={id} onClick={() => locate(id)}>
                          原文 #{id}
                        </button>
                      ))}
                    </details>
                  )}
                  {m.status === "失败" && (
                    <p>
                      {m.detail.error}{" "}
                      <button disabled={busy} onClick={() => void retry(m.id)}>
                        重试
                      </button>
                    </p>
                  )}
                  {m.reminder && (
                    <div className="feedback">
                      <p>
                        {m.rule} · {m.event_url}
                      </p>
                      {["有用", "无需提醒"].map((v) => (
                        <button
                          key={v}
                          aria-pressed={v === m.feedback}
                          onClick={() =>
                            run(
                              () =>
                                call("reminder.feedback", {
                                  id: m.reminder,
                                  value: v,
                                }),
                              m.id,
                            )
                          }
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.detail.permission && (
                    <div>
                      <p>{m.detail.target?.join("，")}</p>
                      {!resolved.has(
                        m.detail.task + "/" + m.detail.permission,
                      ) &&
                        data.tasks.some(
                          (t) => t.id === m.detail.task && t.state === "执行中",
                        ) &&
                        [true, false].map((allow) => (
                          <button
                            key={String(allow)}
                            disabled={allow && !m.detail.allow}
                            onClick={() =>
                              run(() =>
                                call("task.permission", {
                                  id: m.detail.task,
                                  permission: m.detail.permission,
                                  allow,
                                }),
                              )
                            }
                          >
                            {allow ? "允许一次" : "拒绝"}
                          </button>
                        ))}
                    </div>
                  )}
                </article>
              ))}
              {data.tasks.map((t) => (
                <WorkDirectory key={t.id} task={t} run={run} />
              ))}
            </section>
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <div className="actions">
                <select
                  aria-label="对话操作"
                  value={mode}
                  onChange={(e) => setMode(e.target.value)}
                >
                  <option>提问</option>
                  <option>关注 PR</option>
                  <option>委托任务</option>
                </select>
                {focus && (
                  <button type="button" onClick={() => setFocus(null)}>
                    {focus} ×
                  </button>
                )}
                {mode === "关注 PR" && (
                  <input
                    type="number"
                    min="1"
                    aria-label="PR 编号"
                    required
                    placeholder="PR 编号"
                    value={number}
                    onChange={(e) => setNumber(e.target.value)}
                  />
                )}
              </div>
              <textarea
                ref={editor}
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
                required
                maxLength={12000}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  mode === "关注 PR"
                    ? "在等这个 PR 的什么进展？"
                    : mode === "委托任务"
                      ? "希望 Claude Code 在本地完成什么？"
                      : "给云仪发消息…"
                }
              />
              <button
                className="primary"
                disabled={!online || busy || !input.trim()}
              >
                <ArrowUp size={17} />
                发送
              </button>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
