import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileWarning, Minus, Plus, RotateCw, X } from "lucide-react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
const Markdown = lazy(() => import("react-markdown"));
const PanelCard = lazy(() =>
  import("./Panel").then((module) => ({ default: module.PanelCard })),
);
import type { Panel, ResourceReference } from "./client";
import { openExternal } from "./client";
import { allowUrl, useResourceText, useResourceUrl } from "./resource";
import { readViewState, saveViewState, cleanWebParams } from "./viewState";
import { resourceKindLabel } from "./Resources";

export function ResourcePanel({ resource, onClose, opener }: {
  resource: ResourceReference;
  onClose: () => void;
  opener?: HTMLElement | null;
}) {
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
      (opener ?? document.querySelector<HTMLElement>(".composer textarea"))?.focus();
    };
  }, [onClose, opener]);
  return (
    <aside className="resource-panel" aria-label={`${resource.name} 资源面板`}>
      <header>
        <div>
          <strong>{resource.name}</strong>
          <small>{resourceKindLabel(resource)}</small>
        </div>
        <button ref={closeButton} type="button" className="quiet" onClick={onClose}>
          <X size={16} aria-hidden="true" />
          关闭
        </button>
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

export function PanelSidePane({ panel, messageId, onClose, opener }: {
  panel: Panel;
  messageId: number;
  onClose: () => void;
  opener?: HTMLElement | null;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      (opener ?? document.querySelector<HTMLElement>(".composer textarea"))?.focus();
    };
  }, [onClose, opener]);
  return (
    <aside className="resource-panel" aria-label={`${panel.title} 面板`}>
      <header>
        <div>
          <strong>{panel.title}</strong>
          <small>交互面板</small>
        </div>
        <button ref={closeButton} type="button" className="quiet" onClick={onClose}>
          <X size={16} aria-hidden="true" />
          关闭
        </button>
      </header>
      <div className="resource-body">
        <Suspense fallback={<p className="resource-loading">正在加载面板…</p>}>
          <PanelCard part={panel} messageId={messageId} side />
        </Suspense>
      </div>
    </aside>
  );
}

function Failure({ text, onRetry }: { text: string; onRetry: () => void }) {  return (
    <div className="resource-failure" role="status">
      <FileWarning size={22} aria-hidden="true" />
      <p>{text}</p>
      <button type="button" onClick={onRetry}>
        <RotateCw size={14} aria-hidden="true" />
        重试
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
  if (error) return <Failure text={error} onRetry={onRetry} />;
  if (!url) return <Loading text="正在加载图片…" />;
  return (
    <button
      type="button"
      className={`image-view${zoomed ? " zoomed" : ""}`}
      onClick={() => setZoomed((value) => !value)}
      aria-label={zoomed ? "还原图片大小" : "放大图片"}
    >
      <img src={url} alt={resource.name} />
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
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(() => readViewState(resource).page ?? 1);
  const [scale, setScale] = useState(() => readViewState(resource).zoom ?? 1);
  const [failure, setFailure] = useState("");

  useEffect(() => {
    if (!url) return;
    let active = true;
    let task: PDFDocumentLoadingTask | null = null;
    void (async () => {
      const [pdfjs, worker] = await Promise.all([
        import("pdfjs-dist"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
      ]);
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      task = pdfjs.getDocument({ url });
      const loaded = await task.promise;
      if (!active) {
        void task.destroy();
        return;
      }
      setDocument(loaded);
      setPages(loaded.numPages);
      const saved = readViewState(resource).page ?? 1;
      setPage(Math.min(Math.max(1, saved), loaded.numPages));
    })().catch(() => {
      if (active) setFailure("PDF 当前无法解析，可下载后用系统阅读器查看。");
    });
    return () => {
      active = false;
      void task?.destroy();
    };
  }, [url, resource.id, resource.version]);

  useEffect(() => {
    if (!document || !canvas.current) return;
    let active = true;
    const target = Math.min(Math.max(1, page), document.numPages);
    void document.getPage(target).then(async (pdfPage) => {
      if (!active || !canvas.current) return;
      const ratio = window.devicePixelRatio || 1;
      const viewport = pdfPage.getViewport({ scale: scale * ratio });
      canvas.current.width = Math.floor(viewport.width);
      canvas.current.height = Math.floor(viewport.height);
      canvas.current.style.width = `${Math.floor(viewport.width / ratio)}px`;
      await pdfPage.render({
        canvas: canvas.current,
        canvasContext: canvas.current.getContext("2d")!,
        viewport,
      }).promise;
    }).catch(() => {
      if (active) setFailure("这一页无法显示。");
    });
    saveViewState(resource, { page: target, zoom: scale });
    return () => {
      active = false;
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
      <div className="pdf-toolbar">
        <button type="button" className="quiet" aria-label="上一页" disabled={page <= 1}
          onClick={() => setPage((value) => Math.max(1, value - 1))}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span>{pages ? `${page} / ${pages}` : "加载中…"}</span>
        <button type="button" className="quiet" aria-label="下一页" disabled={!pages || page >= pages}
          onClick={() => setPage((value) => Math.min(pages, value + 1))}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        <button type="button" className="quiet" aria-label="缩小" disabled={scale <= 0.5}
          onClick={() => setScale((value) => Math.max(0.5, value - 0.25))}>
          <Minus size={14} aria-hidden="true" />
        </button>
        <button type="button" className="quiet" aria-label="放大" disabled={scale >= 3}
          onClick={() => setScale((value) => Math.min(3, value + 0.25))}>
          <Plus size={14} aria-hidden="true" />
        </button>
        <a href={url} download={resource.name} aria-label="下载 PDF">
          <Download size={14} aria-hidden="true" />
        </a>
      </div>
      <div className="pdf-canvas">
        <canvas ref={canvas} aria-label={resource.name} />
      </div>
    </div>
  );
}

function WebView({ resource, onRetry }: { resource: ResourceReference; onRetry: () => void }) {
  const { text, error } = useResourceText(resource);
  const [source, setSource] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { type?: string; params?: unknown };
      if (data?.type !== "yunyi.params") return;
      saveViewState(resource, { webParams: cleanWebParams(data.params) });
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [resource.id, resource.version]);
  if (error) return <Failure text={error} onRetry={onRetry} />;
  if (text === undefined) return <Loading text="正在加载网页…" />;
  return (
    <div className="web-view">
      <div className="web-toolbar">
        <button type="button" className="quiet" onClick={() => setSource((value) => !value)}>
          {source ? "查看页面" : "查看源码"}
        </button>
      </div>
      {source ? (
        <pre className="code-view">{text}</pre>
      ) : (
        <iframe
          ref={frame}
          title={resource.name}
          sandbox="allow-scripts"
          srcDoc={text}
          onLoad={() => {
            // 页面可显式提交参数；父页面在重开时把已保存的参数交回页面。
            frame.current?.contentWindow?.postMessage(
              {
                type: "yunyi.restore",
                params: readViewState(resource).webParams ?? {},
              },
              "*",
            );
          }}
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
