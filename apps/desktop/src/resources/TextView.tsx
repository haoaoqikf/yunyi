import type { ResourceReference } from "../contracts/resource";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import type { Components } from "react-markdown";
import { WebLink } from "../webLink";
import { allowUrl, resourceKey, useResourceUrl } from "../resource";
import { readViewState, saveViewState, subscribeTextParagraph } from "../viewState";
import { Failure, Loading } from "./PreviewStatus";

const Markdown = lazy(() => import("react-markdown"));

const documentMarkdownComponents: Components = {
  a: ({ node: _node, href, children, ...link }) => <WebLink {...link} href={href}>{children}</WebLink>,
};

export function TextView({ resource, onRetry, markdown }: {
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
