import type { ResourceReference } from "./contracts/resource";
import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./design-system/components/Button";
import { resourceKey, useResourceUrl } from "./resource";
import { saveViewState } from "./viewState";
import { useVideoPosition } from "./useVideoPosition";
import { TextView } from "./resources/TextView";
import { Failure, Loading } from "./resources/PreviewStatus";
import { PdfView } from "./resources/PdfView";
import { WebView } from "./resources/WebView";

const TableResource = lazy(() => import("./TableResource").then(module => ({default: module.TableResource})));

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

function ResourceView({ resource, onRetry, active, tableMonths }: {
  resource: ResourceReference;
  active: boolean;
  tableMonths?: number;
  onRetry: () => void;
}) {
  if (resource.kind === "image") return <ImageView resource={resource} onRetry={onRetry} />;
  if (resource.kind === "video") return <VideoView resource={resource} onRetry={onRetry} active={active} />;
  if (resource.kind === "pdf") return <PdfView resource={resource} active={active} onRetry={onRetry} />;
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
