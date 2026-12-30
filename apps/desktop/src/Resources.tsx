import type { ResourceReference } from "./contracts/resource";
import { Button } from "./design-system/components/Button";
import { createContext, lazy, Suspense, useContext, useState, type ReactNode } from "react";
import { ArrowUpRight, Code, File, FileText, Globe, Image as ImageIcon, Maximize2, Play } from "lucide-react";
import { parseResourceHref, resourceKey, useResourceUrl } from "./resource";
import { useVideoPosition } from "./useVideoPosition";
import "./resource-preview.css";

const VisualWebView = lazy(() => import("./resources/WebView").then(({ WebView }) => ({ default: WebView })));

export type OpenResource = (resource: ResourceReference) => void;
export const ActiveResourcePreview = createContext<string | null>(null);

function ResourcePreviewLink({resource, onOpen}: {resource: ResourceReference; onOpen: OpenResource}) {
  return <Button variant="bare" className="preview-link" type="button" data-preview-trigger={resourceKey(resource)} onClick={() => onOpen(resource)}>
    <KindIcon kind={resource.kind} /><span>{resource.name}</span><small>已展开</small>
  </Button>;
}


const labels: Record<ResourceReference["kind"], string> = {
  image: "图片",
  video: "视频",
  document: "文档",
  code: "代码",
  pdf: "PDF",
  web: "网页",
};

export function resourceKindLabel(ref: ResourceReference) {
  return ref.kind === "document" && /\.(csv|xlsx)$/i.test(ref.name) ? "表格" : labels[ref.kind] ?? "资源";
}

export function KindIcon({ kind }: { kind: ResourceReference["kind"] }) {
  if (kind === "image") return <ImageIcon size={16} aria-hidden="true" />;
  if (kind === "video") return <Play size={16} aria-hidden="true" />;
  if (kind === "code") return <Code size={16} aria-hidden="true" />;
  if (kind === "web") return <Globe size={16} aria-hidden="true" />;
  if (kind === "pdf") return <FileText size={16} aria-hidden="true" />;
  return <File size={16} aria-hidden="true" />;
}

function useInlineImage(resource: ResourceReference) {
  const { url, error } = useResourceUrl(resource);
  const [failedUrl, setFailedUrl] = useState<string>();
  const status = error ? "无法读取图片" : url && failedUrl === url ? "图片无法解码" : undefined;
  return { url, status, onError: () => setFailedUrl(url) };
}

function pauseOtherVideos(current: HTMLVideoElement) {
  document.querySelectorAll("video").forEach((video) => {
    if (video !== current) video.pause();
  });
}

export function ResourceThumb({ resource, onOpen }: {
  resource: ResourceReference;
  onOpen: OpenResource;
}) {
  const active = useContext(ActiveResourcePreview) === resourceKey(resource);
  const { url, status, onError } = useInlineImage(resource);
  return (
    <Button variant="bare" type="button" className={active ? "preview-link" : status ? "resource-chip" : "resource-thumb"}
      data-preview-trigger={resourceKey(resource)} onClick={() => onOpen(resource)} title={`打开${resource.name}`}>
      {active ? <><KindIcon kind={resource.kind} /><span>{resource.name}</span><small>已展开</small></> :
       status ? <><KindIcon kind={resource.kind} /><span>{resource.name}</span><small>{status}</small></> :
       url ? <img src={url} alt={resource.name} onError={onError} /> : <span>
          <KindIcon kind={resource.kind} />加载中…
       </span>}
    </Button>
  );
}

export function ResourceChip({ resource, onOpen, paragraph }: {
  resource: ResourceReference;
  onOpen: OpenResource;
  paragraph?: number;
}) {
  return (
    <Button variant="bare" type="button" className="resource-chip" data-preview-trigger={resourceKey(resource)} title={`打开${resource.name}`}
      onClick={() => onOpen(resource)}>
      <KindIcon kind={resource.kind} />
      <span>{resource.name}{paragraph ? ` · 第 ${paragraph} 段` : ""}</span>
      <small>{resourceKindLabel(resource)}</small>
    </Button>
  );
}

export function WebArtifactCard({resource,onOpen,summary,notes}: {
  resource: ResourceReference; onOpen: OpenResource; summary?: string; notes?: ReactNode;
}) {
  const active = useContext(ActiveResourcePreview) === resourceKey(resource);
  const title = resource.name.replace(/\.html?$/i,"").trim() || resource.name;
  return <section className="web-artifact-card" aria-label={title}>
    <div className="web-artifact-head">
      <span className="web-artifact-icon"><KindIcon kind="web" /></span>
      <div className="web-artifact-identity">
        <h2 title={resource.name}>{title}</h2>
        <span className="web-artifact-kind">交互网页</span>
      </div>
      <Button variant="bare" className="web-artifact-open" data-preview-trigger={resourceKey(resource)}
        onClick={() => onOpen(resource)} aria-label={`${active ? "已展开预览" : "打开预览"}：${title}`}>
        {active ? "已展开" : "打开预览"}<ArrowUpRight size={14} aria-hidden="true" />
      </Button>
    </div>
    {summary && <p className="web-artifact-summary" data-message-copy-body>{summary}</p>}
    {notes}
  </section>;
}

const resourceLink = /!?\[(?:\\.|[^\]\\\n])*\]\((resource:[^)\s]+)\)/g;

/** A single delivered web artifact leads its reply; inline citations stay in the prose. */
export function standaloneWebArtifact(resources: ResourceReference[], body: string) {
  const web = resources.filter(ref => ref.kind === "web" && !ref.inline_visual);
  if (web.length !== 1) return undefined;
  const ref = web[0];
  const links = [...body.matchAll(resourceLink)].filter(([,href]) => {
    const parsed = parseResourceHref(href);
    return parsed && !parsed.paragraph && `${parsed.id}/${parsed.version}` === resourceKey(ref);
  });
  return links.every(match => {
    const start = match.index;
    const end = start + match[0].length;
    const lineStart = body.lastIndexOf("\n",start - 1) + 1;
    const lineEnd = body.indexOf("\n",end);
    return !body.slice(lineStart,start).trim() && !body.slice(end,lineEnd === -1 ? undefined : lineEnd).trim();
  }) ? ref : undefined;
}

/** Markdown 正文和说明共用去重结果，附件尾部也使用同一资源版本键。 */
export function uniqueResourceLinks(body: string, seen: Set<string>) {
  if (!body.includes("resource:")) return body;
  return body.replace(resourceLink, (whole, href: string) => {
    const parsed = parseResourceHref(href);
    if (!parsed) return whole;
    const key = `${parsed.id}/${parsed.version}${parsed.paragraph ? `#p${parsed.paragraph}` : ""}`;
    if (seen.has(key)) return "";
    seen.add(key);
    return whole;
  });
}

export function MessageResources({ resources, body, onOpen, featured, assistant = false, claimed = [] }: {
  resources?: ResourceReference[];
  body: string;
  onOpen: OpenResource;
  featured?: ResourceReference;
  assistant?: boolean;
  claimed?: string[];
}) {
  const used = new Set<string>([...claimed, ...(featured ? [resourceKey(featured)] : [])]);
  if (body) {
    for (const match of body.matchAll(resourceLink)) {
      const parsed = parseResourceHref(match[1]);
      if (parsed) used.add(`${parsed.id}/${parsed.version}`);
    }
  }
  const remaining = (resources ?? []).filter((resource) => {
    const key = resourceKey(resource);
    if (used.has(key)) return false;
    used.add(key);
    return true;
  });
  if (!remaining.length) return null;
  return (
    <div className="message-resources" aria-label="本条消息的资源">
      {remaining.map((resource) =>
        resource.kind === "image" ? (assistant ? (
          <ResourceImage key={resourceKey(resource)} resource={resource} alt={resource.name} onOpen={onOpen} />
        ) : (
          <ResourceThumb
            key={resourceKey(resource)}
            resource={resource}
            onOpen={onOpen}
          />
        )) : (
          <ResourceChip
            key={resourceKey(resource)}
            resource={resource}
            onOpen={onOpen}
          />
        ),
      )}
    </div>
  );
}

export function ResourceImage({ resource, alt, onOpen }: {
  resource: ResourceReference;
  alt: string;
  onOpen: OpenResource;
}) {
  const active = useContext(ActiveResourcePreview) === resourceKey(resource);
  const { url, status, onError } = useInlineImage(resource);
  return <Button variant="bare" type="button" className={active ? "preview-link" : status || !url ? "resource-chip" : "inline-image"}
    data-preview-trigger={resourceKey(resource)} data-resource-image-state={active ? "expanded" : status ? "error" : url ? "loaded" : "loading"} onClick={() => onOpen(resource)} title={`打开${resource.name}`}>
    {active ? <><KindIcon kind={resource.kind} /><span>{resource.name}</span><small>已展开</small></> :
      url && !status ? <img src={url} alt={alt || resource.name} onError={onError} /> :
      <><KindIcon kind={resource.kind} /><span>{resource.name}</span><small>{status ?? "正在加载图片…"}</small></>}
  </Button>;
}

export function InlineVideo({ resource, onOpen }: {
  resource: ResourceReference;
  onOpen: OpenResource;
}) {
  const active = useContext(ActiveResourcePreview) === resourceKey(resource);
  return active ? <ResourcePreviewLink resource={resource} onOpen={onOpen} /> :
    <VideoMedia resource={resource} onOpen={onOpen} />;
}

function VideoMedia({resource, onOpen}: {resource: ResourceReference; onOpen: OpenResource}) {
  const { url, error } = useResourceUrl(resource);
  const position = useVideoPosition(resource);
  const [failedUrl, setFailedUrl] = useState("");
  if (error || url && failedUrl === url) {
    return (
      <Button variant="bare" type="button" className="resource-chip" data-preview-trigger={resourceKey(resource)} onClick={() => onOpen(resource)}>
        <KindIcon kind="video" />
        <span>{resource.name}</span>
        <small>无法播放</small>
      </Button>
    );
  }
  return (
    <figure className="inline-video">
      {url ? (
        <video
          controls
          preload="metadata"
          src={url}
          onError={() => setFailedUrl(url)}
          {...position}
          onPlay={(event) => pauseOtherVideos(event.currentTarget)}
        />
      ) : (
        <span className="resource-loading">正在加载视频…</span>
      )}
      <figcaption>
        <Button variant="bare" type="button" data-preview-trigger={resourceKey(resource)} aria-label={`展开播放：${resource.name}`} onClick={() => onOpen(resource)}>展开播放</Button>
      </figcaption>
    </figure>
  );
}

export function VisualReply({ resource, onOpen, summary, notes, hideExpand = false }: {
  resource: ResourceReference;
  onOpen: OpenResource;
  summary?: string;
  notes?: ReactNode;
  hideExpand?: boolean;
}) {
  const active = useContext(ActiveResourcePreview) === resourceKey(resource);
  return active ? <WebArtifactCard resource={resource} onOpen={onOpen} summary={summary} notes={notes} /> :
    <WebMedia resource={resource} onOpen={onOpen} summary={summary} notes={notes} hideExpand={hideExpand} />;
}

function WebMedia({resource, onOpen, summary, notes, hideExpand}: {resource: ResourceReference; onOpen: OpenResource; summary?: string; notes?: ReactNode; hideExpand?: boolean}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <section className="visual-reply" aria-label="交互演示">
      <Suspense fallback={<div className="visual-loading" role="status">正在加载预览…</div>}>
        <VisualWebView key={attempt} resource={resource} inline onRetry={() => setAttempt(attempt + 1)}
          fallback={<WebArtifactCard resource={resource} onOpen={onOpen} summary={summary} notes={notes} />}
          footer={<>{summary && <p className="web-artifact-summary" data-message-copy-body>{summary}</p>}{notes}</>}
          expand={!hideExpand && <Button variant="bare" className="visual-expand" data-preview-trigger={resourceKey(resource)} type="button" onClick={() => onOpen(resource)}
            aria-label="展开演示" title="展开演示"><Maximize2 size={16} aria-hidden="true" /></Button>}
        />
      </Suspense>
    </section>
  );
}
