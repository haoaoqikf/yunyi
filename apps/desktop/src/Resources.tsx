import { lazy, Suspense, useRef, useState } from "react";
import { Code, File, FileText, Globe, Image as ImageIcon, Maximize2, Play } from "lucide-react";
import type { ResourceReference } from "./client";
import { parseResourceHref, resourceKey, useResourceUrl } from "./resource";
import { readViewState, saveViewState } from "./viewState";
import "./resource-preview.css";

const VisualWebView = lazy(() => import("./ResourcePanel").then(({ WebView }) => ({ default: WebView })));

export type OpenResource = (resource: ResourceReference, presentation?: "focus") => void;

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

function KindIcon({ kind }: { kind: ResourceReference["kind"] }) {
  if (kind === "image") return <ImageIcon size={15} aria-hidden="true" />;
  if (kind === "video") return <Play size={15} aria-hidden="true" />;
  if (kind === "code") return <Code size={15} aria-hidden="true" />;
  if (kind === "web") return <Globe size={15} aria-hidden="true" />;
  if (kind === "pdf") return <FileText size={15} aria-hidden="true" />;
  return <File size={15} aria-hidden="true" />;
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
  const { url, error } = useResourceUrl(resource);
  return (
    <button
      type="button"
      className="resource-thumb"
      onClick={() => onOpen(resource)}
      title={`打开${resource.name}`}
    >
      {url ? (
        <img src={url} alt={resource.name} />
      ) : (
        <span className={error ? "resource-missing" : ""}>
          <KindIcon kind={resource.kind} />
          {error ? "无法读取" : "加载中…"}
        </span>
      )}
    </button>
  );
}

export function ResourceChip({ resource, onOpen, wide = false }: {
  resource: ResourceReference;
  onOpen: OpenResource;
  wide?: boolean;
}) {
  return (
    <button type="button" className="resource-chip" title={`打开${resource.name}`}
      onClick={() => wide ? onOpen(resource, "focus") : onOpen(resource)}>
      <KindIcon kind={resource.kind} />
      <span>{resource.name}</span>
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
    const key = `${parsed.id}/${parsed.version}`;
    if (seen.has(key)) return "";
    seen.add(key);
    return whole;
  });
}

/** 流中 Markdown 暂不渲染；已经有卡片的资源链接不再以原始语法重复显示。 */
export function hideAttachedResourceLinks(body: string, resources: ResourceReference[]) {
  const keys = new Set(resources.map(resourceKey));
  return body.replace(resourceLink, (whole, href: string) => {
    const parsed = parseResourceHref(href);
    return parsed && keys.has(`${parsed.id}/${parsed.version}`) ? "" : whole;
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
  const { url, error } = useResourceUrl(resource);
  if (error) return <ResourceChip resource={resource} onOpen={onOpen} />;
  if (!url) return <span className="resource-loading">正在加载图片…</span>;
  return (
    <button
      type="button"
      className="inline-image"
      onClick={() => onOpen(resource)}
      title={`打开${resource.name}`}
    >
      <img src={url} alt={alt || resource.name} />
    </button>
  );
}

export function InlineVideo({ resource, onOpen }: {
  resource: ResourceReference;
  onOpen: OpenResource;
}) {
  const { url, error } = useResourceUrl(resource);
  const lastSaved = useRef(0);
  if (error) {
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
        <button type="button" onClick={() => onOpen(resource)}>在右侧播放</button>
      </figcaption>
    </figure>
  );
}

export function VisualReply({ resource, onOpen }: {
  resource: ResourceReference;
  onOpen: OpenResource;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <section className="visual-reply" aria-label="交互演示">
      <Suspense fallback={<div className="visual-loading" role="status">正在加载预览…</div>}>
        <VisualWebView key={attempt} resource={resource} inline onRetry={() => setAttempt(attempt + 1)}
          fallback={<ResourceChip resource={resource} onOpen={onOpen} wide />}
          expand={<button className="visual-expand" type="button" onClick={() => onOpen(resource)}
            aria-label="在右侧放大" title="在右侧放大"><Maximize2 size={15} aria-hidden="true" /></button>}
        />
      </Suspense>
    </section>
  );
}
