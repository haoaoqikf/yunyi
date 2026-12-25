import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./design-system/components/Button";
import { openExternal } from "./client";
import { browserClient, mobileClient } from "./clientHost";
import { webUrl } from "./webLink";

type Navigation = { id: number; url?: string; phase: "loading" | "ready" | "failed" | "blocked"; back?: boolean };

// Serialize show/resize/hide/close across surface replacements. Without this, an
// older async creation could finish over a dialog or a different preview.
let pending: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>) {
  const next = pending.then(task);
  pending = next.catch(() => {});
  return next;
}
function send(id: number, action: string, params: Record<string, unknown> = {}) {
  return enqueue(() => invoke("web_preview", { id, action, ...params }));
}

export function WebPreview(props: { id: number; url: string; enabled: boolean }) {
  // Arbitrary remote sites cannot be reliably embedded (frame policies).
  if (mobileClient()) return <div className="web-preview"><p>在手机浏览器中打开网页。</p><Button onClick={()=>void openExternal(props.url)}>打开链接</Button></div>;
  if (browserClient()) return <div className="web-preview" data-web-state="external">
    <div className="web-preview-tools"><span className="web-preview-address" title={props.url}>{new URL(props.url).host}</span>
      <a href={webUrl(props.url) ?? "#"} target="_blank" rel="noopener noreferrer">在新标签页打开</a></div>
    <p className="web-preview-status">外部网页在浏览器的新标签页中打开，当前云仪现场保持不变。</p>
  </div>;
  return <NativeWebPreview {...props}/>;
}
function NativeWebPreview({ id, url, enabled }: { id: number; url: string; enabled: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [nav, setNav] = useState<Navigation>({ id, phase: "loading" });
  const [failure, setFailure] = useState("");
  const [operation, setOperation] = useState("");
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const started = useRef(false);
  const commandInFlight = useRef(false);
  const [pendingCommand, setPendingCommand] = useState<"back" | "reload" | "retry">();
  const latest = useRef(url);
  const subscribed = useRef<Promise<unknown>>(Promise.resolve());
  useLayoutEffect(() => {
    let live = true;
    const subscription = listen<Navigation>("web-preview-navigation", ({ payload }) => {
      if (!live || payload.id !== id) return;
      if (payload.url && webUrl(payload.url)) latest.current = payload.url;
      setNav(value => payload.phase === "blocked" ? { ...payload, back: value.back } : payload);
    });
    subscribed.current = subscription.catch(() => {});
    return () => {
      live = false;
      void subscription.then(unlisten => unlisten()).catch(() => {});
      started.current = false;
      void send(id, "close").catch(() => {});
    };
  }, [id]);

  useLayoutEffect(() => {
    if (!enabled) {
      void send(id, "hide").catch(() => {});
      return;
    }
    const node = viewport.current;
    if (!node) return;
    let active = true, raf = 0, previous = "", updating = false;
    const sync = () => {
      if (!active || updating) return;
      const rect = node.getBoundingClientRect();
      const scale = window.devicePixelRatio;
      const x = Math.ceil(Math.max(0, rect.left) * scale);
      const y = Math.ceil(Math.max(0, rect.top) * scale);
      const width = Math.floor(Math.min(window.innerWidth, rect.right) * scale) - x;
      const height = Math.floor(Math.min(window.innerHeight, rect.bottom) * scale) - y;
      if (width <= 0 || height <= 0) return;
      const size = [x, y, width, height];
      const key = size.join(",");
      if (key === previous) return;
      previous = key;
      updating = true;
      void enqueue(async () => {
        await subscribed.current;
        if (!active) return;
        const action = started.current ? "layout" : "open";
        await invoke("web_preview", { id, action, url: latest.current, bounds: size });
        started.current = true;
        if (active) setFailure("");
      }).catch(() => {
        started.current = false;
        if (active) setFailure("当前环境无法加载内置网页。");
      }).finally(() => { updating = false; });
    };
    // Native child coordinates must track position as well as size, including
    // grid changes and scale changes with the same CSS-size rectangle.
    const track = () => { sync(); raf = requestAnimationFrame(track); };
    raf = requestAnimationFrame(track);
    return () => {
      active = false;
      cancelAnimationFrame(raf);
      void send(id, "hide").catch(() => {});
    };
  }, [id, enabled, attempt]);

  useEffect(() => {
    setSlow(false);
    if (nav.phase !== "loading" || failure) return;
    const timer = setTimeout(() => setSlow(true), 15000);
    return () => clearTimeout(timer);
  }, [nav, failure]);

  const command = (action: "back" | "reload") => {
    if (commandInFlight.current) return;
    setOperation("");
    if (!started.current) {
      setFailure("");
      setNav({ id, phase: "loading" });
      setAttempt(value => value + 1);
      return;
    }
    const retry = action === "reload" && nav.phase === "failed";
    const next = retry ? "retry" : action;
    commandInFlight.current = true;
    setPendingCommand(next);
    if (action === "reload") setNav(value => ({ ...value, phase: "loading" }));
    void send(id, next, retry ? { url: latest.current } : {}).catch(() => {
      setNav(value => ({ ...value, phase: "failed" }));
      setOperation("无法完成操作，请重试。");
    }).finally(() => {
      commandInFlight.current = false;
      setPendingCommand(undefined);
    });
  };
  const external = () => {
    setOperation("");
    void openExternal(latest.current).catch(() => setOperation("无法打开系统浏览器。"));
  };
  const message = failure || (nav.phase === "failed" ? "网页加载失败。"
    : nav.phase === "blocked" ? "已阻止网页打开新窗口、下载或跳转到不支持的地址。" : "");
  return <div className="web-preview" data-web-state={failure ? "unavailable" : nav.phase}>
    <div className="web-preview-tools">
      <Button variant="quiet" onClick={() => command("back")} disabled={!nav.back || Boolean(failure)}
        aria-disabled={pendingCommand ? true : undefined}>返回</Button>
      <Button variant="quiet" onClick={() => command("reload")} aria-disabled={pendingCommand ? true : undefined}>
        {pendingCommand === "retry" ? "正在重试…" : pendingCommand === "reload" ? "正在刷新…"
          : failure || nav.phase === "failed" ? "重试" : "刷新"}
      </Button>
      <span className="web-preview-address" title={latest.current}>{new URL(latest.current).host}</span>
      <Button variant="quiet" onClick={external}>在浏览器中打开</Button>
    </div>
    {(message || operation || nav.phase === "loading") && <p className="web-preview-status" role="status">
      {operation || message || (slow ? "网页加载较慢，可刷新或手动外开。" : "正在加载网页…")}
    </p>}
    <div className="web-preview-viewport" ref={viewport} aria-label="网页内容" />
  </div>;
}
