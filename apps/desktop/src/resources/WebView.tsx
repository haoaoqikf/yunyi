import type { ResourceReference } from "../contracts/resource";
import { mobileClient } from "../clientHost";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "../design-system/components/Button";
import { artifactAppearance, injectArtifactDesign, observeArtifactAppearance, syncArtifactAppearance } from "../design-system/artifact";
import { injectViewParams, restrictArtifactHtml, useResourceText } from "../resource";
import { readWebParams, publishWebParams, subscribeWebParams } from "../viewState";
import { Failure, Loading } from "./PreviewStatus";

const MAX_INLINE_HEIGHT = 620;
// 320px 窄窗仍保留安全的单一打开入口；普通正文可用更窄的读取列。
const MIN_INLINE_WIDTH = 288;

function validDimension(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 1_000_000;
}

export function WebView({ resource, onRetry, inline = false, fallback, expand, footer }: {
  resource: ResourceReference;
  onRetry: () => void;
  inline?: boolean;
  fallback?: ReactNode;
  expand?: ReactNode;
  footer?: ReactNode;
}) {
  const { text, error } = useResourceText(resource);
  const [guardReady,setGuardReady] = useState<boolean | null>(()=>mobileClient() ? false : isTauri() ? null : true);
  useEffect(()=>{
    if (mobileClient() || !isTauri()) return;
    let active = true;
    // Native runtime reports the WebView2 frame-navigation guard outcome.
    void invoke<boolean>("artifact_guard_ready").then(value=>{if(active)setGuardReady(value===true);},
      ()=>{if(active)setGuardReady(false);});
    return ()=>{active=false;};
  },[]);
  const [source, setSource] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const fitContainer = useRef<HTMLDivElement>(null);
  const [visualHeight, setVisualHeight] = useState(0);
  const [fit, setFit] = useState<"checking" | "inline" | "wide">("checking");
  const [initialParams, setInitialParams] = useState(() => readWebParams(resource));
  const webReady = useRef(false);
  const fitTimer = useRef<number>(0);
  const waitForBlur = useRef(false);
  const rejectedWidth = useRef(0);
  const themed = resource.escape_html === true;
  // Build once per resource/parameter revision, not on appearance changes.
  // Theme updates go over the narrow visual-only channel and preserve iframe state.
  const srcDoc = useMemo(() => {
    if (text === undefined) return undefined;
    const documentHtml = injectViewParams(text, initialParams, inline);
    return restrictArtifactHtml(themed ? injectArtifactDesign(documentHtml, artifactAppearance()) : documentHtml);
  }, [text, initialParams, inline, themed]);
  useEffect(() => {
    if (themed) return observeArtifactAppearance(() => frame.current);
  }, [themed]);

  const loseFit = () => {
    rejectedWidth.current = frame.current?.clientWidth ?? 0;
    if (document.activeElement === frame.current) waitForBlur.current = true;
    else setFit("wide");
  };
  useLayoutEffect(() => {
    const stop = subscribeWebParams(resource, (params, origin) => {
      const target = frame.current?.contentWindow;
      if (target && target !== origin) target.postMessage({ type: "yunyi.restore", params }, "*");
    });
    const blurTo = () => {
      if (!waitForBlur.current || document.activeElement === frame.current) return;
      waitForBlur.current = false;
      setFit("wide");
    };
    const receive = (event: MessageEvent) => {
      const view = frame.current;
      if (!view || event.origin !== "null" || !event.source || event.source !== view.contentWindow) return;
      const data = event.data as {
        type?: string; params?: unknown; height?: unknown; width?: unknown;
        usableWidth?: unknown; viewportHeight?: unknown; extent?: unknown; clipped?: unknown;
      };
      if (inline && data?.type === "yunyi.visual-size") {
        const { width, usableWidth, height, viewportHeight, extent, clipped } = data;
        if (!validDimension(width) || !validDimension(usableWidth) || !validDimension(height)
          || !validDimension(viewportHeight) || !validDimension(extent) || typeof clipped !== "boolean"
          || Math.abs(width - view.clientWidth) > 3 || usableWidth - width > 3
          || Math.abs(viewportHeight - view.clientHeight) > 20) return;
        if (clipped || width < MIN_INLINE_WIDTH || extent > usableWidth + 3 || height > MAX_INLINE_HEIGHT + 2) {
          window.clearTimeout(fitTimer.current);
          loseFit();
        } else {
          // 本帧就把所需高度与可见状态一起提交；离屏 iframe 可能不再发 resize。
          // 后续高度只增长，避免 vh 布局和父容器互相驱动。
          if (height > view.clientHeight + 2)
            setVisualHeight((current) => Math.max(current, Math.min(MAX_INLINE_HEIGHT, Math.ceil(height))));
          window.clearTimeout(fitTimer.current);
          waitForBlur.current = false;
          setFit((current) => current === "checking" ? "inline" : current);
        }
      } else if (data?.type === "yunyi.preview-ready") {
        webReady.current = true;
      } else if (data?.type === "yunyi.params" && webReady.current) {
        publishWebParams(resource, data.params, event.source);
      }
    };
    window.addEventListener("message", receive);
    document.addEventListener("focusin", blurTo);
    return () => {
      window.removeEventListener("message", receive);
      document.removeEventListener("focusin", blurTo);
      window.clearTimeout(fitTimer.current);
      stop();
    };
  }, [inline, resource.id, resource.version]);
  useLayoutEffect(() => {
    if (!inline || fit !== "wide" || !fitContainer.current) return;
    const target = fitContainer.current;
    const observer = new ResizeObserver(() => {
      if (target.clientWidth < Math.max(MIN_INLINE_WIDTH, rejectedWidth.current + 32)) return;
      // 只有显著变宽才以保存的状态复测；若再次失败，门槛随实际失败宽度前移。
      webReady.current = false;
      setInitialParams(readWebParams(resource));
      setVisualHeight(0);
      setFit("checking");
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [inline, fit, resource.id, resource.version]);
  function switchView() {
    webReady.current = false;
    if (source) setInitialParams(readWebParams(resource));
    setSource(!source);
  }
  function loaded() {
    if (themed) syncArtifactAppearance(frame.current);
    if (!inline || fit !== "checking") return;
    // 没有尺寸回报也不能让不可用的 iframe 一直占据会话。
    fitTimer.current = window.setTimeout(() => {
      setFit((current) => {
        if (current !== "checking") return current;
        rejectedWidth.current = frame.current?.clientWidth ?? 0;
        return "wide";
      });
    }, 1800);
  }
  if (guardReady === null) return <><Loading text="正在检查演示隔离环境…" />{footer}</>;
  if (guardReady === false) return <><p role="status">{mobileClient() ? "移动端暂不执行 HTML 演示，请在电脑或 Web 端打开。" : "当前 WebView2 未启用演示隔离防护，已停止执行网页。"}</p>{!inline && text !== undefined && <details><summary>查看源码</summary><pre className="code-view">{text}</pre></details>}{footer}</>;
  if (error) return <><Failure text={error} onRetry={onRetry} retryLabel="重新加载预览" />{footer}</>;
  if (text === undefined) return <><Loading text="正在加载预览…" />{footer}</>;
  if (inline && fit === "wide")
    return <div ref={fitContainer} className="web-view web-fit-fallback">{fallback}</div>;
  const checking = inline && fit === "checking";
  return (<>
    <div ref={fitContainer} className={checking ? "web-view web-fit-checking" : "web-view"}>
      {checking && <span className="web-fit-status" role="status">正在加载预览…</span>}
      {inline && <div className="visual-tools">{!checking && expand}</div>}
      {!inline && <div className="web-toolbar">
        <Button variant="quiet" onClick={switchView}>
          {source ? "查看页面" : "查看源码"}
        </Button>
      </div>}
      {source ? (
        <pre className="code-view">{text}</pre>
      ) : (
        <iframe
          ref={frame}
          data-yunyi-artifact={themed || undefined}
          title={resource.name}
          sandbox="allow-scripts"
          aria-hidden={checking || undefined}
          tabIndex={checking ? -1 : undefined}
          onLoad={loaded}
          style={inline && visualHeight ? { minHeight: visualHeight } : undefined}
          srcDoc={srcDoc}
          referrerPolicy="no-referrer"
          allow="camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; usb 'none'; display-capture 'none'"
        />
      )}
    </div>
    {footer}
  </>);
}
