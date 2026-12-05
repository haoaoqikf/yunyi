import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Download, FileWarning, Minus, Plus, RotateCw } from "lucide-react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker, RenderTask } from "pdfjs-dist";
const Markdown = lazy(() => import("react-markdown"));
const PanelCard = lazy(() =>
  import("./Panel").then((module) => ({ default: module.PanelCard })),
);
import type { Panel, ResourceReference } from "./client";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { openExternal } from "./client";
import { allowUrl, injectViewParams, useResourceText, useResourceUrl } from "./resource";
import { readViewState, saveViewState, readWebParams, publishWebParams, subscribeWebParams } from "./viewState";
import { KindIcon, resourceKindLabel } from "./Resources";

type PreviewControls = { onTogglePreviewFocus?: () => void; previewFocused?: boolean };

function PreviewFocusButton({ onTogglePreviewFocus, previewFocused }: PreviewControls) {
  if (!onTogglePreviewFocus) return null;
  const label = previewFocused ? "恢复分栏" : "全宽预览";
  return (
    <Button variant="quiet" onClick={onTogglePreviewFocus} aria-label={label} title={label}>
      <Icon name={previewFocused ? "collapse" : "expand"} size="toolbar" />
      <span>{label}</span>
    </Button>
  );
}

export function ResourcePanel({ resource, onClose, onTogglePreviewFocus, previewFocused }: {
  resource: ResourceReference;
  onClose: () => void;
} & PreviewControls) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <aside className="resource-panel" aria-label={`${resource.name} 资源面板`}>
      <header>
        <div>
          <div className="resource-title"><KindIcon kind={resource.kind} /><strong>{resource.name}</strong></div>
          <small>{resourceKindLabel(resource)}</small>
        </div>
        <div className="resource-panel-actions">
          <PreviewFocusButton onTogglePreviewFocus={onTogglePreviewFocus} previewFocused={previewFocused} />
          <Button ref={closeButton} variant="quiet" onClick={onClose} aria-label="关闭" title="关闭">
            <Icon name="close" size="toolbar" /><span>关闭</span>
          </Button>
        </div>
      </header>
      <div className="resource-body">
        <ResourceView
          key={`${attempt}:${resource.id}:${resource.version}`}
          resource={resource}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      </div>
    </aside>
  );
}

export function PanelSidePane({ panel, messageId, block, onClose, onTogglePreviewFocus, previewFocused }: {
  panel: Panel;
  messageId: number;
  block?: number;
  onClose: () => void;
} & PreviewControls) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <aside className="resource-panel" aria-label={`${panel.title} 面板`}>
      <header>
        <div>
          <div className="resource-title"><strong>{panel.title}</strong></div>
          <small>交互面板</small>
        </div>
        <div className="resource-panel-actions">
          <PreviewFocusButton onTogglePreviewFocus={onTogglePreviewFocus} previewFocused={previewFocused} />
          <Button ref={closeButton} variant="quiet" onClick={onClose} aria-label="关闭" title="关闭">
            <Icon name="close" size="toolbar" /><span>关闭</span>
          </Button>
        </div>
      </header>
      <div className="resource-body">
        <div className="preview-figure">
          <Suspense fallback={<p className="resource-loading" role="status">正在加载面板…</p>}>
            <PanelCard part={panel} messageId={messageId} block={block} side />
          </Suspense>
        </div>
      </div>
    </aside>
  );
}

function Failure({ text, onRetry, retryLabel = "重试" }: { text: string; onRetry: () => void; retryLabel?: string }) {
  return (
    <div className="resource-failure" role="status">
      <FileWarning size={22} aria-hidden="true" />
      <p>{text}</p>
      <button type="button" onClick={onRetry}>
        <RotateCw size={14} aria-hidden="true" />
        {retryLabel}
      </button>
    </div>
  );
}

function Loading({ text }: { text: string }) {
  return <p className="resource-loading" role="status">{text}</p>;
}

function ResourceView({ resource, onRetry }: {
  resource: ResourceReference;
  onRetry: () => void;
}) {
  if (resource.kind === "image") return <ImageView resource={resource} onRetry={onRetry} />;
  if (resource.kind === "video") return <VideoView resource={resource} onRetry={onRetry} />;
  if (resource.kind === "pdf") return <PdfView resource={resource} onRetry={onRetry} />;
  if (resource.kind === "web") return <WebView resource={resource} onRetry={onRetry} />;
  return <TextView resource={resource} onRetry={onRetry} markdown={resource.kind === "document" && /\.(md|markdown)$/i.test(resource.name)} />;
}

function ImageView({ resource, onRetry }: { resource: ResourceReference; onRetry: () => void }) {
  const { url, error } = useResourceUrl(resource);
  const [zoomed, setZoomed] = useState(false);
  const [broken, setBroken] = useState(false);
  if (error || broken) return <Failure text={error ?? "图片无法解码，文件可能已损坏。"} onRetry={onRetry} />;
  if (!url) return <Loading text="正在加载图片…" />;
  return (
    <button
      type="button"
      className={`image-view${zoomed ? " zoomed" : ""}`}
      onClick={() => setZoomed((value) => !value)}
      aria-label={zoomed ? "还原图片大小" : "放大图片"}
    >
      <img src={url} alt={resource.name} onError={() => setBroken(true)} />
    </button>
  );
}

function VideoView({ resource, onRetry }: { resource: ResourceReference; onRetry: () => void }) {
  const { url, error } = useResourceUrl(resource);
  if (error) return <Failure text={error} onRetry={onRetry} />;
  if (!url) return <Loading text="正在加载视频…" />;
  return (
    <video
      className="video-view"
      controls
      autoPlay={false}
      preload="metadata"
      src={url}
      onLoadedMetadata={(event) => {
        const saved = readViewState(resource).time;
        if (saved && saved < event.currentTarget.duration) {
          event.currentTarget.currentTime = saved;
        }
      }}
      onPlay={(event) => {
        document.querySelectorAll("video").forEach((video) => {
          if (video !== event.currentTarget) video.pause();
        });
      }}
      onTimeUpdate={(event) => saveViewState(resource, { time: event.currentTarget.currentTime })}
    />
  );
}

function PdfView({ resource, onRetry }: { resource: ResourceReference; onRetry: () => void }) {
  const { url, error } = useResourceUrl(resource);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(() => readViewState(resource).page ?? 1);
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
    }).catch(() => {
      if (active) setFailure("这一页无法显示。");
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
        <p>{failure}</p>
        <a href={url} download={resource.name}>
          <Download size={14} aria-hidden="true" /> 下载 PDF
        </a>
        <button type="button" onClick={onRetry}>重试</button>
      </div>
    );
  }
  return (
    <div className="pdf-view">
      <div className="pdf-canvas">
        <canvas ref={canvas} aria-label={resource.name} />
      </div>
      <div className="pdf-toolbar">
        <button type="button" className="quiet" aria-label="上一页" disabled={page <= 1}
          onClick={() => setPage((value) => Math.max(1, value - 1))}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span>{document ? `${page} / ${document.numPages}` : "加载中…"}</span>
        <button type="button" className="quiet" aria-label="下一页" disabled={!document || page >= document.numPages}
          onClick={() => setPage((value) => Math.min(document?.numPages ?? value, value + 1))}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        <button type="button" className="quiet" aria-label="缩小" disabled={scale <= 0.5}
          onClick={() => setScale((value) => Math.max(0.5, value - 0.25))}>
          <Minus size={16} aria-hidden="true" />
        </button>
        <span aria-label="缩放比例">{Math.round(scale * 100)}%</span>
        <button type="button" className="quiet" aria-label="放大" disabled={scale >= 3}
          onClick={() => setScale((value) => Math.min(3, value + 0.25))}>
          <Plus size={16} aria-hidden="true" />
        </button>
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

export function WebView({ resource, onRetry, inline = false, fallback, expand }: {
  resource: ResourceReference;
  onRetry: () => void;
  inline?: boolean;
  fallback?: ReactNode;
  expand?: ReactNode;
}) {
  const { text, error } = useResourceText(resource);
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
  if (error) return <Failure text={error} onRetry={onRetry} retryLabel="重新加载预览" />;
  if (text === undefined) return <Loading text="正在加载预览…" />;
  if (inline && fit === "wide")
    return <div ref={fitContainer} className="web-view web-fit-fallback">{fallback}</div>;
  const checking = inline && fit === "checking";
  return (
    <div ref={fitContainer} className={checking ? "web-view web-fit-checking" : "web-view"}>
      {checking && <span className="web-fit-status" role="status">正在加载预览…</span>}
      {inline && <div className="visual-tools">{!checking && expand}</div>}
      {!inline && <div className="web-toolbar">
        <button type="button" className="quiet" onClick={switchView}>
          {source ? "查看页面" : "查看源码"}
        </button>
      </div>}
      {source ? (
        <pre className="code-view">{text}</pre>
      ) : (
        <iframe
          ref={frame}
          title={resource.name}
          sandbox="allow-scripts"
          aria-hidden={checking || undefined}
          tabIndex={checking ? -1 : undefined}
          onLoad={loaded}
          style={inline && visualHeight ? { minHeight: visualHeight } : undefined}
          srcDoc={injectViewParams(text, initialParams, inline)}
        />
      )}
    </div>
  );
}

function TextView({ resource, onRetry, markdown }: {
  resource: ResourceReference;
  onRetry: () => void;
  markdown: boolean;
}) {
  const { text, error } = useResourceText(resource);
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (text === undefined || !scroller.current) return;
    scroller.current.scrollTop = readViewState(resource).scroll ?? 0;
  }, [text, resource.id, resource.version]);
  if (error) return <Failure text={error} onRetry={onRetry} />;
  if (text === undefined) return <Loading text="正在加载内容…" />;
  return (
    <div
      className="text-view"
      ref={scroller}
      onScroll={(event) => saveViewState(resource, { scroll: event.currentTarget.scrollTop })}
    >
      {markdown ? (
        <div className="body markdown">
          <Suspense fallback={<pre>{text}</pre>}>
            <Markdown skipHtml urlTransform={allowUrl} components={{
              a: ({ node: _node, href, children, ...link }) => (
                <a
                  {...link}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => {
                    if (!href) return;
                    event.preventDefault();
                    void openExternal(href);
                  }}
                >{children}</a>
              ),
            }}>{text}</Markdown>
          </Suspense>
        </div>
      ) : (
        <pre className="code-view">{text}</pre>
      )}
    </div>
  );
}
