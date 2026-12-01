import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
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
} from "./client";
import { MemoryPanel } from "./MemoryPanel";
import { Settings } from "./Settings";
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
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [panel, setPanel] = useState("对话");
  const [focus, setFocus] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState("提问");
  const [number, setNumber] = useState("");
  const [notice, setNotice] = useState("");
  const [online, setOnline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [anchor, setAnchor] = useState<number | null>(null);
  const sequence = useRef(0);
  const pageEnd = useRef<number | null>(null);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    const value = await call<TimelineData>("timeline", { at: pageEnd.current });
    if (id === sequence.current) setData(value);
  }, []);
  const readSettings = useCallback(
    async () => setSettings(await call<SettingsData>("settings")),
    [],
  );
  const connect = useCallback(async (restart = false) => {
    try {
      await invoke("reconnect", {restart});
      await call("status");
      await Promise.all([refresh(), readSettings()]);
      setOnline(true);
      setNotice("");
    } catch (e) {
      setOnline(false);
      setNotice(errorText(e));
    }
  }, [refresh, readSettings]);
  useEffect(() => {
    let active = true;
    let redraw: ReturnType<typeof setTimeout> | undefined;
    const subs = [
      listen<{ name: string; data: { text?: string } }>("core-event", (e) => {
        if (!active || !validEnvelope(e.payload)) return;
        if (e.payload.name === "notice") setNotice(e.payload.data.text || "");
        else if (e.payload.name !== "ready" && redraw === undefined) {
          redraw = setTimeout(()=>{
            redraw = undefined;
            void refresh().catch((e) => setNotice(errorText(e)));
          },80);
        }
      }),
      listen("core-offline", () => {
        if (active) {
          setOnline(false);
          setNotice("本地核心已断开。");
        }
      }),
      listen<{ message: number; item: string }>("open-reminder", (e) => {
        if (active) {
          setPanel("对话");
          setFocus(e.payload.item);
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
  }, [connect, refresh]);
  useEffect(() => {
    if (anchor !== null && panel === "对话")
      document
        .getElementById("msg-" + anchor)
        ?.scrollIntoView({ block: "center" });
  }, [anchor, panel, data]);
  function locate(id: number) {
    setPanel("对话");
    setAnchor(id);
    if (!data.messages.some((m) => m.id === id)) page(id);
  }
  function page(at: number | null) {
    pageEnd.current = at;
    void refresh().catch((e) => setNotice(errorText(e)));
  }
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setNotice("");
    try {
      await action();
      await refresh();
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function submit() {
    pageEnd.current = null;
    setAnchor(null);
    void run(async () => {
      const text = input.trim();
      if (mode === "关注 PR")
        await call("github.follow", { number: Number(number), reason: text });
      else if (mode === "委托任务")
        await call("task.prepare", { goal: text, item: focus });
      else await call("chat.send", { text, item: focus });
      setInput("");
      setNumber("");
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
          <i />
          云仪
        </div>
        <nav>
          {["对话", "记忆", "设置"].map((p) => (
            <button
              key={p}
              aria-current={panel === p ? "page" : undefined}
              onClick={() => {
                setPanel(p);
                if (p === "设置")
                  void readSettings().catch((e) => setNotice(errorText(e)));
              }}
            >
              {p}
            </button>
          ))}
        </nav>
        <h2>关注的事项</h2>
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
        <footer>
          <span className={online ? "dot online" : "dot"} />
          {online ? "本地核心已连接" : "本地核心未连接"}
        </footer>
      </aside>
      <main>
        <header>
          <h1>
            {panel === "对话"
              ? "我的对话"
              : panel === "记忆"
                ? "偏好与来源"
                : "应用设置"}
          </h1>
          {online && data.items.length > 0 && (
            <button
              disabled={busy}
              onClick={() => run(() => call("github.poll"))}
            >
              立即采集
            </button>
          )}
        </header>
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
        {(!online || notice.includes("核心未响应")) && <button onClick={()=>connect(true)}>重新连接</button>}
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
            <section className="thread" aria-label="连续对话">
              {data.older && (
                <button onClick={() => page(data.messages[0].id - 1)}>
                  更早的记录
                </button>
              )}
              {data.newer && (
                <button onClick={() => page(null)}>返回最新记录</button>
              )}
              {!data.messages.length && (
                <div className="empty">
                  <i />
                  <h2>从这里开始对话</h2>
                  {settings && !settings.default && (
                    <button onClick={() => setPanel("设置")}>
                      配置问答模型
                    </button>
                  )}
                </div>
              )}
              {data.messages.map((m) => (
                <article
                  key={m.id}
                  id={"msg-" + m.id}
                  className={anchor === m.id ? "highlight" : ""}
                >
                  <div className="meta">
                    <b>{m.role}</b>
                    {m.item && <span>{m.item}</span>}
                    <time>{m.created} UTC</time>
                  </div>
                  <div className="body">{m.body}</div>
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
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(() => call("chat.retry", { id: m.id }))
                        }
                      >
                        重试
                      </button>
                    </p>
                  )}
                  {m.status === "发送中" && <small>正在等待回答…</small>}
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
                            run(() =>
                              call("reminder.feedback", {
                                id: m.reminder,
                                value: v,
                              }),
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
                      : "想跟进什么？"
                }
              />
              <button
                className="primary"
                disabled={!online || busy || !input.trim()}
              >
                发送
              </button>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
