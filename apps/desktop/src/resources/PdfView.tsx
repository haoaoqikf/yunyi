import type { ResourceReference } from "../contracts/resource";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileWarning, Minus, Plus } from "lucide-react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker, RenderTask } from "pdfjs-dist";
import { Button } from "../design-system/components/Button";
import { useResourceUrl } from "../resource";
import { readViewState, saveViewState, subscribePdfPage } from "../viewState";
import { Failure, Loading } from "./PreviewStatus";

export function PdfView({ resource, active, onRetry }: { resource: ResourceReference; active: boolean; onRetry: () => void }) {
  const { url, error } = useResourceUrl(resource);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pageScroller = useRef<HTMLDivElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(() => readViewState(resource).page ?? 1);
  const [renderedPage, setRenderedPage] = useState<number | null>(null);
  const initialPosition = useRef(readViewState(resource).pdfPosition);
  const positionedPage = useRef<number | null>(null);
  const [pageFailure, setPageFailure] = useState<{ page: number; scale: number }>();
  useLayoutEffect(() => {
    // 启动恢复时 PDF 可能在隐藏面板内完成绘制。等待显示后再定位，
    // 避免零高度容器丢失偏移。同页缩放和再次展开保留用户当前的位置。
    if (!active || renderedPage === null || !pageScroller.current || positionedPage.current === renderedPage) return;
    positionedPage.current = renderedPage;
    const saved = initialPosition.current;
    initialPosition.current = undefined;
    pageScroller.current.scrollTop = saved?.page === renderedPage ? saved.top : 0;
    pageScroller.current.scrollLeft = saved?.page === renderedPage ? saved.left : 0;
  }, [active, renderedPage]);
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
          if (active && !loadingPage && !failedPage) saveViewState(resource, { pdfPosition: {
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
