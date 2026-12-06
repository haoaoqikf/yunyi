import { createContext, lazy, Suspense, useContext, useRef, useState } from "react";
import { Code, File, FileText, Globe, Image as ImageIcon, Maximize2, Play } from "lucide-react";
import type { ResourceReference } from "./client";
import { parseResourceHref, resourceKey, useResourceUrl } from "./resource";
import { readViewState, saveViewState } from "./viewState";
import "./resource-preview.css";

const VisualWebView = lazy(() => import("./ResourcePanel").then(({ WebView }) => ({ default: WebView })));

export type OpenResource = (resource: ResourceReference, presentation?: "focus") => void;
export const ActiveResourcePreview = createContext<string | null>(null);

function ResourcePreviewLink({resource, onOpen}: {resource: ResourceReference; onOpen: OpenResource}) {
  return <button className="preview-link" type="button" onClick={() => onOpen(resource)}>
    <KindIcon kind={resource.kind} /><span>{resource.name}</span><small>正在右侧查看</small>
  </button>;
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
  return labels[ref.kind] ?? "资源";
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
    <button type="button" className={active ? "preview-link" : status ? "resource-chip" : "resource-thumb"}
      data-preview-trigger={resourceKey(resource)} onClick={() => onOpen(resource)} title={`打开${resource.name}`}>
      {active ? <><KindIcon kind={resource.kind} /><span>{resource.name}</span><small>正在右侧查看</small></> :
       status ? <><KindIcon kind={resource.kind} /><span>{resource.name}</span><small>{status}</small></> :
       url ? <img src={url} alt={resource.name} onError={onError} /> : <span>
          <KindIcon kind={resource.kind} />加载中…
       </span>}
    </button>
  );
}

export function ResourceChip({ resource, onOpen, wide = false, paragraph }: {
  resource: ResourceReference;
  onOpen: OpenResource;
  wide?: boolean;
  paragraph?: number;
}) {
  return (
    <button type="button" className="resource-chip" data-preview-trigger={resourceKey(resource)} title={`打开${resource.name}`}
      onClick={() => wide ? onOpen(resource, "focus") : onOpen(resource)}>
      <KindIcon kind={resource.kind} />
      <span>{resource.name}{paragraph ? ` · 第 ${paragraph} 段` : ""}</span>
      <small>{wide ? "打开完整预览" : resourceKindLabel(resource)}</small>
    </button>
  );
}

const resourceLink = /!?\[(?:\\.|[^\]\\\n])*\]\((resource:[^)\s]+)\)/g;

/** Markdown 正文和说明共用去重结果，附件尾部也使用同一资源版本键。 */
export function uniqueResourceLinks(body: string, featured?: ResourceReference) {
  const seen = new Set<string>(featured ? [resourceKey(featured)] : []);
  return body.replace(resourceLink, (whole, href: string) => {
    const parsed = parseResourceHref(href);
    if (!parsed) return whole;
    const key = `${parsed.id}/${parsed.version}${parsed.paragraph ? `#p${parsed.paragraph}` : ""}`;
    if (seen.has(key)) return "";
    seen.add(key);
    return whole;
  });
}

export function MessageResources({ resources, body, onOpen, featured, assistant = false }: {
  resources?: ResourceReference[];
  body: string;
  onOpen: OpenResource;
  featured?: ResourceReference;
  assistant?: boolean;
}) {
  const used = new Set<string>(featured ? [resourceKey(featured)] : []);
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
  return <button type="button" className={active ? "preview-link" : status || !url ? "resource-chip" : "inline-image"}
    data-preview-trigger={resourceKey(resource)} onClick={() => onOpen(resource)} title={`打开${resource.name}`}>
    {active ? <><KindIcon kind={resource.kind} /><span>{resource.name}</span><small>正在右侧查看</small></> :
      url && !status ? <img src={url} alt={alt || resource.name} onError={onError} /> :
      <><KindIcon kind={resource.kind} /><span>{resource.name}</span><small>{status ?? "正在加载图片…"}</small></>}
  </button>;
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
  const lastSaved = useRef(0);
  const [failedUrl, setFailedUrl] = useState("");
  if (error || url && failedUrl === url) {
    return (
      <button type="button" className="resource-chip" onClick={() => onOpen(resource)}>
        <KindIcon kind="video" />
        <span>{resource.name}</span>
        <small>无法播放</small>
      </button>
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
          onLoadedMetadata={(event) => {
            const saved = readViewState(resource).time;
            if (saved && saved < event.currentTarget.duration) {
              event.currentTarget.currentTime = saved;
            }
          }}
          onPlay={(event) => pauseOtherVideos(event.currentTarget)}
          onTimeUpdate={(event) => {
            const now = Math.floor(event.currentTarget.currentTime);
            if (now !== lastSaved.current) {
              lastSaved.current = now;
              saveViewState(resource, { time: event.currentTarget.currentTime });
            }
          }}
        />
      ) : (
        <span className="resource-loading">正在加载视频…</span>
      )}
      <figcaption>
        <button type="button" data-preview-trigger={resourceKey(resource)} onClick={() => onOpen(resource)}>在右侧播放</button>
      </figcaption>
    </figure>
  );
}

export function VisualReply({ resource, onOpen }: {
  resource: ResourceReference;
  onOpen: OpenResource;
}) {
  const active = useContext(ActiveResourcePreview) === resourceKey(resource);
  return active ? <ResourcePreviewLink resource={resource} onOpen={onOpen} /> :
    <WebMedia resource={resource} onOpen={onOpen} />;
}

function WebMedia({resource, onOpen}: {resource: ResourceReference; onOpen: OpenResource}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <section className="visual-reply" aria-label="交互演示">
      <Suspense fallback={<div className="visual-loading" role="status">正在加载预览…</div>}>
        <VisualWebView key={attempt} resource={resource} inline onRetry={() => setAttempt(attempt + 1)}
          fallback={<ResourceChip resource={resource} onOpen={onOpen} wide />}
          expand={<button className="visual-expand" data-preview-trigger={resourceKey(resource)} type="button" onClick={() => onOpen(resource)}
            aria-label="在右侧放大" title="在右侧放大"><Maximize2 size={16} aria-hidden="true" /></button>}
        />
      </Suspense>
    </section>
  );
}
