import type { ResourceReference } from "./contracts/resource";
import { mobileClient } from "./clientHost";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Download, FileWarning, Minus, Plus, RotateCw } from "lucide-react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker, RenderTask } from "pdfjs-dist";
import type { Components } from "react-markdown";
const TableResource = lazy(() => import("./TableResource").then(module => ({default: module.TableResource})));
const Markdown = lazy(() => import("react-markdown"));
import { Button } from "./design-system/components/Button";
import { WebLink } from "./webLink";
import { artifactAppearance, injectArtifactDesign, observeArtifactAppearance, syncArtifactAppearance } from "./design-system/artifact";
import { allowUrl, injectViewParams, restrictArtifactHtml, resourceKey, useResourceText, useResourceUrl } from "./resource";
import { readViewState, saveViewState, readWebParams, publishWebParams, subscribeWebParams, subscribePdfPage, subscribeTextParagraph } from "./viewState";
import { useVideoPosition } from "./useVideoPosition";

const documentMarkdownComponents: Components = {
  a: ({ node: _node, href, children, ...link }) => <WebLink {...link} href={href}>{children}</WebLink>,
};

export function ResourceContent({ resource, active = true, tableMonths }: { resource: ResourceReference; active?: boolean; tableMonths?: number }) {
  const [attempt, setAttempt] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  function retry() {
    // Retrying replaces the failed view; keep keyboard focus in its stable parent.
    if (content.current?.contains(document.activeElement)) content.current.focus({ preventScroll: true });
    setAttempt(value => value + 1);
  }
  return (
    <div ref={content} className="resource-content" role="region" aria-label="资源预览内容" tabIndex={-1}>
      <ResourceView key={resourceKey(resource) + ":" + attempt} resource={resource} onRetry={retry} active={active} tableMonths={tableMonths} />
    </div>
  );
}

function Failure({ text, onRetry, retryLabel = "重试", alternative }: { text: string; onRetry: () => void; retryLabel?: string; alternative?: ReactNode }) {
  return (
    <div className="resource-failure" role="status">
      <FileWarning size={22} aria-hidden="true" />
      <p>{text}</p>
      <Button onClick={onRetry}>
        <RotateCw size={14} aria-hidden="true" />
        {retryLabel}
      </Button>
      {alternative}
    </div>
  );
}

function Loading({ text }: { text: string }) {
  return <p className="resource-loading" role="status">{text}</p>;
}

function ResourceView({ resource, onRetry, active, tableMonths }: {
  resource: ResourceReference;
  active: boolean;
  tableMonths?: number;
  onRetry: () => void;
}) {
  if (resource.kind === "image") return <ImageView resource={resource} onRetry={onRetry} />;
  if (resource.kind === "video") return <VideoView resource={resource} onRetry={onRetry} active={active} />;
  if (resource.kind === "pdf") return <PdfView resource={resource} onRetry={onRetry} />;
  if (resource.kind === "document" && /\.(?:csv|xlsx)$/i.test(resource.name)) return <Suspense fallback={<Loading text="正在读取表格…" />}>
    <TableResource key={resource.id + "/" + resource.version} resource={resource} months={tableMonths} />
  </Suspense>;
  if (resource.kind === "web") return active || !resource.escape_html ? <WebView resource={resource} onRetry={onRetry} /> : <Loading text="演示已暂停" />;
  return <TextView resource={resource} onRetry={onRetry} markdown={resource.kind === "document" && /\.(md|markdown)$/i.test(resource.name)} />;
}

function ImageView({ resource, onRetry }: { resource: ResourceReference; onRetry: () => void }) {
  const { url, error } = useResourceUrl(resource);
  const [zoomWidth, setZoomWidth] = useState<number>();
  const zoomed = zoomWidth !== undefined;
  const image = useRef<HTMLImageElement>(null);
  const [broken, setBroken] = useState(false);
  if (error || broken) return <Failure text={error ?? "图片无法解码，文件可能已损坏。"} onRetry={onRetry}
    alternative={url && <a href={url} download={resource.name}>下载原图</a>} />;
  if (!url) return <Loading text="正在加载图片…" />;
  return (
    <Button variant="bare"
      type="button"
      className={`image-view${zoomed ? " zoomed" : ""}`}
      onClick={() => {
        if (zoomed) { setZoomWidth(undefined); return; }
        const img = image.current;
        if (!img?.naturalWidth) return;
        const fitted = img.getBoundingClientRect().width;
        // Oversized images return to native pixels; already-fitted small
        // images need an explicit enlargement for Zoom to have an effect.
        setZoomWidth(img.naturalWidth > fitted + 1 ? img.naturalWidth : Math.ceil(fitted * 2));
      }}
      aria-label={zoomed ? "还原图片大小" : "放大图片"}
    >
      <img ref={image} src={url} alt={resource.name} style={zoomed ? {width:zoomWidth, height:"auto"} : undefined} onError={() => setBroken(true)} />
    </Button>
  );
}

function VideoView({ resource, onRetry, active }: { resource: ResourceReference; onRetry: () => void; active: boolean }) {
  const { url, error } = useResourceUrl(resource);
  const position = useVideoPosition(resource);
  const wrapper = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const video = wrapper.current?.querySelector("video");
    if (!video || active) return;
    video.pause();
    if (video.readyState > 0) saveViewState(resource, {time: video.currentTime});
  }, [active, resource]);
  const [failedUrl, setFailedUrl] = useState("");
  if (error) return <Failure text={error} onRetry={onRetry} />;
  if (!url) return <Loading text="正在加载视频…" />;
  if (failedUrl === url) return <Failure
    text="视频无法播放，文件可能损坏或编码不受支持。" onRetry={onRetry}
    alternative={<a href={url} download={resource.name}>下载视频</a>} />;
  return (
    <div ref={wrapper} className="resource-video-player"><video
      className="video-view"
      controls
      autoPlay={false}
      preload="metadata"
      src={url}
      onError={() => setFailedUrl(url)}
      {...position}
      onPlay={(event) => {
        document.querySelectorAll("video").forEach((video) => {
          if (video !== event.currentTarget) video.pause();
        });
      }}
    /></div>
  );
}

function PdfView({ resource, onRetry }: { resource: ResourceReference; onRetry: () => void }) {
  const { url, error } = useResourceUrl(resource);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pageScroller = useRef<HTMLDivElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(() => readViewState(resource).page ?? 1);
  const [renderedPage, setRenderedPage] = useState<number | null>(null);
  const initialPosition = useRef(readViewState(resource).pdfPosition);
  const [pageFailure, setPageFailure] = useState<{ page: number; scale: number }>();
  useLayoutEffect(() => {
    // Start a newly painted page at its top. Zoom only repaints the same
    // page, and reopening the preserved preview does not change its page.
    if (renderedPage === null || !pageScroller.current) return;
    const saved = initialPosition.current;
    initialPosition.current = undefined;
    pageScroller.current.scrollTop = saved?.page === renderedPage ? saved.top : 0;
    pageScroller.current.scrollLeft = saved?.page === renderedPage ? saved.left : 0;
  }, [renderedPage]);
  useEffect(() => subscribePdfPage(resource, target => {
    setPage(document ? Math.min(target, document.numPages) : target);
  }), [resource, document]);
  const [scale, setScale] = useState(() => readViewState(resource).zoom ?? 1);
  const [failure, setFailure] = useState("");

  useEffect(() => {
    if (!url) return;
    let active = true;
    let task: PDFDocumentLoadingTask | null = null;
    let worker: PDFWorker | null = null;
    let port: Worker | null = null;
    void (async () => {
      const [pdfjs, WorkerModule] = await Promise.all([
        import("pdfjs-dist"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?worker"),
      ]);
      if (!active) return;
      // 每个预览独立拥有工作线程，切换文件时不会共享或销毁别人的线程。
      port = new WorkerModule.default();
      worker = pdfjs.PDFWorker.create({ port });
      task = pdfjs.getDocument({ url, worker });
      const loaded = await task.promise;
      if (!active) return;
      setDocument(loaded);
      const saved = readViewState(resource).page ?? 1;
      setPage(Math.min(Math.max(1, saved), loaded.numPages));
    })().catch(() => {
      if (active) setFailure("PDF 当前无法解析，可下载后用系统阅读器查看。");
    });
    return () => {
      active = false;
      void (async () => {
        try {
          await task?.destroy();
        } catch {
          // 快速关闭时工作线程中的加载可能已被中断。
        } finally {
          worker?.destroy();
          port?.terminate();
        }
      })();
    };
  }, [url, resource.id, resource.version]);

  useEffect(() => {
    if (!document || !canvas.current) return;
    let active = true;
    let renderTask: RenderTask | null = null;
    const target = Math.min(Math.max(1, page), document.numPages);
    void document.getPage(target).then(async (pdfPage) => {
      if (!active || !canvas.current) return;
      const ratio = window.devicePixelRatio || 1;
      const viewport = pdfPage.getViewport({ scale: scale * ratio });
      // 先绘制到独立画布，连续翻页或缩放时仅呈现最后一次完成的渲染。
      const next = window.document.createElement("canvas");
      next.width = Math.floor(viewport.width);
      next.height = Math.floor(viewport.height);
      renderTask = pdfPage.render({ canvas: next, viewport });
      await renderTask.promise;
      const visible = canvas.current;
      if (!active || !visible) return;
      visible.width = next.width;
      visible.height = next.height;
      visible.style.width = `${Math.floor(viewport.width / ratio)}px`;
      visible.getContext("2d")!.drawImage(next, 0, 0);
      setPageFailure(undefined);
      setRenderedPage(target);
    }).catch(() => {
      if (active) setPageFailure({ page: target, scale });
    });
    saveViewState(resource, { page: target, zoom: scale });
    return () => {
      active = false;
      renderTask?.cancel();
    };
  }, [document, page, scale, resource]);

  if (error) return <Failure text={error} onRetry={onRetry} />;
  if (!url) return <Loading text="正在加载 PDF…" />;
  if (failure) {
    return (
      <div className="resource-failure">
        <FileWarning size={22} aria-hidden="true" />
        <p role="status">{failure}</p>
        <a href={url} download={resource.name}>
          <Download size={14} aria-hidden="true" /> 下载 PDF
        </a>
        <Button onClick={onRetry}>重试</Button>
      </div>
    );
  }
  // The page selector can advance before the worker supplies its image. Never
  // show pixels from the previous page together with the new page's identity.
  const failedPage = pageFailure?.page === page && pageFailure.scale === scale;
  const loadingPage = renderedPage !== page && !failedPage;
  return (
    <div className="pdf-view">
      <div ref={pageScroller} className="pdf-canvas" aria-busy={loadingPage}
        onScroll={(event) => {
          if (!loadingPage && !failedPage) saveViewState(resource, { pdfPosition: {
            page, top: Math.max(0, event.currentTarget.scrollTop), left: Math.max(0, event.currentTarget.scrollLeft),
          } });
        }}>
        <canvas ref={canvas} aria-label={resource.name} aria-hidden={loadingPage || failedPage}
          style={failedPage ? {display:"none"} : {visibility: loadingPage ? "hidden" : undefined}} />
        {failedPage && <Failure text={`第 ${page} 页无法显示，可翻页、重试或下载原件。`}
          onRetry={onRetry} retryLabel="重试本页" />}
      </div>
      <div className="pdf-toolbar">
        <Button variant="bare" type="button" className="quiet" aria-label="上一页" disabled={page <= 1}
          onClick={() => setPage((value) => Math.max(1, value - 1))}>
          <ChevronLeft size={16} aria-hidden="true" />
        </Button>
        <span role="status">{!document ? "加载中…" : failedPage ? `第 ${page} 页 / 共 ${document.numPages} 页` : loadingPage
          ? `正在加载第 ${page} 页…` : `${page} / ${document.numPages}`}</span>
        <Button variant="bare" type="button" className="quiet" aria-label="下一页" disabled={!document || page >= document.numPages}
          onClick={() => setPage((value) => Math.min(document?.numPages ?? value, value + 1))}>
          <ChevronRight size={16} aria-hidden="true" />
        </Button>
        <Button variant="bare" type="button" className="quiet" aria-label="缩小" disabled={scale <= 0.5}
          onClick={() => setScale((value) => Math.max(0.5, value - 0.25))}>
          <Minus size={16} aria-hidden="true" />
        </Button>
        <span aria-label="缩放比例">{Math.round(scale * 100)}%</span>
        <Button variant="bare" type="button" className="quiet" aria-label="放大" disabled={scale >= 3}
          onClick={() => setScale((value) => Math.min(3, value + 0.25))}>
          <Plus size={16} aria-hidden="true" />
        </Button>
        <a href={url} download={resource.name} aria-label="下载 PDF">
          <Download size={14} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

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

function TextView({ resource, onRetry, markdown }: {
  resource: ResourceReference;
  onRetry: () => void;
  markdown: boolean;
}) {
  // Display and download from the same registered version, without reencoding its bytes.
  const { url, error: urlError } = useResourceUrl(resource);
  const [view, setView] = useState<{ source: string; text?: string; error?: string; downloadOnly?: boolean }>();
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("资源当前不可读取。");
      const type = (response.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
      const knownText = resource.kind === "code" || /\.(?:txt|md|markdown|log|ini|cfg|rst)$/i.test(resource.name)
        || /^(?:text\/|application\/(?:json|xml|javascript|x-yaml)$)/.test(type);
      return knownText ? { source: url, text: await response.text() } : { source: url, downloadOnly: true };
    }).then(result => {
      if (!controller.signal.aborted) setView(result);
    }).catch(() => {
      if (!controller.signal.aborted) setView({ source: url, error: "资源当前不可读取。" });
    });
    return () => controller.abort();
  }, [url, resource.kind, resource.name]);
  const text = view?.source === url ? view?.text : undefined;
  const error = urlError ?? (view?.source === url ? view?.error : undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const highlight = useRef<HTMLSpanElement>(null);
  const [citation, setCitation] = useState<{ paragraph: number; ticket: number }>();
  useLayoutEffect(() => subscribeTextParagraph(resource, setCitation), [resource.id, resource.version]);
  const pieces = citation && text !== undefined
    ? text.replace(/\r\n?/g, "\n").split(/(\n[ \t]*\n(?:[ \t]*\n)*)/)
    : null;
  let paragraph = 0;
  const target = pieces?.findIndex((value, index) => index % 2 === 0 && value.trim() && ++paragraph === citation?.paragraph) ?? -1;
  useLayoutEffect(() => {
    if (text === undefined || !scroller.current) return;
    scroller.current.scrollTop = readViewState(resource).scroll ?? 0;
  }, [text, resource.id, resource.version]);
  useLayoutEffect(() => {
    const marker = highlight.current, container = scroller.current;
    if (!marker || !container) return;
    // Scroll only the preview, not the conversation that supplied the citation.
    const top = marker.getBoundingClientRect().top - container.getBoundingClientRect().top;
    container.scrollTop += top - 12;
    // Let the enclosing preview assign its entry focus first, including
    // when a cached file paints the cited paragraph in the same layout pass.
    const frame = requestAnimationFrame(() => {
      const active = window.document.activeElement;
      const preview = container.closest(".resource-panel");
      // A delayed file read must not override focus moved to another control.
      if (!container.closest("[hidden], [inert]") && (active === window.document.body
          || preview?.contains(active)
          || active?.closest("[data-preview-trigger]")?.getAttribute("data-preview-trigger") === resourceKey(resource)))
        marker.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [text, citation?.ticket, resource.id, resource.version]);
  if (error) return <Failure text={error} onRetry={onRetry} />;
  if (url && view?.source === url && view.downloadOnly) return <div className="resource-failure">
    <p role="status">此格式无法在云仪中预览，可下载原文件。</p>
    <a href={url} download={resource.name}>下载原文件</a>
  </div>;
  if (text === undefined) return <Loading text="正在加载内容…" />;
  return (
    <>
      <div
        className="text-view"
        ref={scroller}
        onScroll={(event) => saveViewState(resource, { scroll: event.currentTarget.scrollTop })}
      >
        {markdown ? (
          <div className="body markdown">
            <Suspense fallback={<pre>{text}</pre>}>
              <Markdown skipHtml urlTransform={allowUrl} components={documentMarkdownComponents}>{text}</Markdown>
            </Suspense>
          </div>
        ) : (
          <pre className="code-view">{pieces && target >= 0 ? pieces.map((part, i) => i === target
            ? <span key={i} className="resource-citation-target" ref={highlight} tabIndex={-1}
                aria-label={`引用位置：第 ${citation!.paragraph} 段`}>{part}</span>
            : part) : text}</pre>
        )}
        {citation && target < 0 && <p role="status">未找到该段落，已显示原文件。</p>}
      </div>
      <div className="text-download">
        <a href={url} download={resource.name}>
          <Download size={14} aria-hidden="true" /> 下载文件
        </a>
      </div>
    </>
  );
}
