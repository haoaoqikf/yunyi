import { lazy, Suspense, useRef, useState } from "react";
import { Code, File, FileText, Globe, Image as ImageIcon, Play } from "lucide-react";
import type { ResourceReference } from "./client";
import { parseResourceHref, resourceKey, useResourceUrl } from "./resource";
import { readViewState, saveViewState } from "./viewState";

const VisualWebView = lazy(() => import("./ResourcePanel").then(({ WebView }) => ({ default: WebView })));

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
  onOpen: (resource: ResourceReference) => void;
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

export function ResourceChip({ resource, onOpen }: {
  resource: ResourceReference;
  onOpen: (resource: ResourceReference) => void;
}) {
  return (
    <button type="button" className="resource-chip" onClick={() => onOpen(resource)}>
      <KindIcon kind={resource.kind} />
      <span>{resource.name}</span>
      <small>{resourceKindLabel(resource)}</small>
    </button>
  );
}

export function MessageResources({ resources, body, onOpen }: {
  resources?: ResourceReference[];
  body: string;
  onOpen: (resource: ResourceReference) => void;
}) {
  const used = new Set<string>();
  if (body) {
    for (const match of body.matchAll(/\((resource:[^)\s]+)\)/g)) {
      const parsed = parseResourceHref(match[1]);
      if (parsed) used.add(`${parsed.id}/${parsed.version}`);
    }
  }
  const remaining = (resources ?? []).filter(
    (resource) => !resource.inline_visual && !used.has(resourceKey(resource)),
  );
  if (!remaining.length) return null;
  return (
    <div className="message-resources" aria-label="本条消息的资源">
      {remaining.map((resource) =>
        resource.kind === "image" ? (
          <ResourceThumb
            key={resourceKey(resource)}
            resource={resource}
            onOpen={onOpen}
          />
        ) : (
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
  onOpen: (resource: ResourceReference) => void;
}) {
  const { url, error } = useResourceUrl(resource);
  if (error) return <span className="resource-missing">{alt || resource.name}（无法读取）</span>;
  if (!url) return <span className="resource-loading">正在加载图片…</span>;
  return (
    <button
      type="button"
      className="inline-image"
      onClick={() => onOpen(resource)}
      title="在右侧查看"
    >
      <img src={url} alt={alt || resource.name} />
    </button>
  );
}

export function InlineVideo({ resource, onOpen }: {
  resource: ResourceReference;
  onOpen: (resource: ResourceReference) => void;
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

export function InlineResource({ resource, onOpen }: {
  resource: ResourceReference;
  onOpen: (resource: ResourceReference) => void;
}) {
  if (resource.kind === "image" || resource.kind === "video") {
    return <ResourceChip resource={resource} onOpen={onOpen} />;
  }
  return <ResourceChip resource={resource} onOpen={onOpen} />;
}

export function VisualReply({ resource, onOpen }: {
  resource: ResourceReference;
  onOpen: (resource: ResourceReference) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <section className="visual-reply" aria-label="交互演示">
      <Suspense fallback={<div className="visual-loading" role="status">正在加载预览…</div>}>
        <VisualWebView key={attempt} resource={resource} inline onRetry={() => setAttempt(attempt + 1)} />
      </Suspense>
      <footer><button type="button" className="quiet" onClick={() => onOpen(resource)}>在右侧放大</button></footer>
    </section>
  );
}
