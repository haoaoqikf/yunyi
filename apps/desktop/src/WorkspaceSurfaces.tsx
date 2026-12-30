import { ContentTransitionTrace, SurfaceEntrance, type MotionRect, type SharedContentTrace } from "./design-system/SurfaceMotion";
import { WebPreview } from "./WebPreview";
import { type LayoutEdit } from "./contentNavigation";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { LazyPanelCard } from "./ReplyCard";
import { KindIcon, resourceKindLabel } from "./Resources";
import { type Surface, type Session, visibleRect, type useWorkspaceSurfaces } from "./workspace/useWorkspaceSurfaces";

const ResourceContent = lazy(() => import("./ResourcePanel").then(m => ({default: m.ResourceContent})));

export function WorkspaceSurfaces({ host, visible, enabled, panelInThread, tableMonths, response, canArrange, onLayout, onDismiss }: {
  host: ReturnType<typeof useWorkspaceSurfaces>;
  visible: boolean;
  enabled: boolean;
  panelInThread: boolean;
  canArrange?: boolean;
  onLayout?: (edit:LayoutEdit)=>void;
  onDismiss?: ()=>void;
  tableMonths?: ReadonlyMap<string,number>;
  response?: ReactNode;
}) {
  const { session, parked, recent, closeVisible, setPanelOutlet } = host;
  const frames = new Map<number, Session>();
  for (const frame of [...recent, parked, session]) if (frame) frames.set(frame.id, frame);
  return <>{!session && host.returnTrace && <ContentTransitionTrace key={host.returnTrace.key} trace={host.returnTrace} onDone={host.clearReturnTrace} />}{Array.from(frames.values()).sort((a, b) => a.id - b.id).map(frame => {
    const active = frame === session && visible;
    if (!active && frame.view.kind === "panel") return null;
    return <SurfaceFrame key={frame.id} id={frame.id} view={frame.view}
      hidden={!active} enabled={active && enabled}
      tableMonths={tableMonths?.get(frame.view.key)} response={active ? response : null}
      onClose={() => { if (active) (onDismiss ?? closeVisible)?.(); }}
      onLayout={active && canArrange ? onLayout : undefined}
      automatic={frame.automatic} entry={frame.entry}
      panelOutlet={active && panelInThread ? setPanelOutlet : undefined}
    />;
  })}</>;
}

function describe(view: Surface, enabled: boolean, tableMonths?: number): {
  name: string;
  title: string;
  glyph?: ReactNode;
  kind?: string;
  content: ReactNode;
} {
  if (view.kind === "resource") {
    const { resource } = view;
    return {
      name: `${resource.name} 资源面板`, title: resource.name,
      glyph: <KindIcon kind={resource.kind} />, kind: resourceKindLabel(resource),
      content: <Suspense fallback={<p className="resource-loading" role="status">正在加载资源…</p>}>
        <ResourceContent resource={resource} active={enabled} tableMonths={tableMonths} />
      </Suspense>,
    };
  }
  if (view.kind === "web") return {
    name: "网页预览", title: "网页预览", content: null,
  };
  const { part, messageId, block } = view.panel;
  return {
    name: `${part.title} 面板`, title: "预览",
    content: <div className="preview-figure">
      <Suspense fallback={<p className="resource-loading" role="status">正在加载面板…</p>}>
        <LazyPanelCard part={part} messageId={messageId} block={block} side />
      </Suspense>
    </div>,
  };
}

function SurfaceFrame({ id, view, enabled, hidden, automatic, entry, onClose, panelOutlet, tableMonths, response, onLayout }: {
  id: number;
  view: Surface;
  enabled: boolean;
  hidden: boolean;
  automatic: boolean;
  entry?: MotionRect;
  onClose: () => void;
  onLayout?: (edit:LayoutEdit)=>void;
  panelOutlet?: (node: HTMLDivElement | null) => void;
  tableMonths?: number;
  response?: ReactNode;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const wasVisible = useRef(false);
  const titleNode = useRef<HTMLDivElement>(null);
  const lastEntry = useRef<MotionRect | undefined>(undefined);
  const [entryTrace, setEntryTrace] = useState<SharedContentTrace | null>(null);
  const clearEntryTrace = useCallback(() => setEntryTrace(null), []);
  useLayoutEffect(() => {
    if (!enabled) { setEntryTrace(null); return; }
    if (!entry || lastEntry.current === entry || view.kind === "web") return;
    lastEntry.current = entry;
    const to = visibleRect(titleNode.current);
    if (to) setEntryTrace({from:entry, to, key:id});
  }, [id, enabled, entry, view.kind]);
  useLayoutEffect(() => {
    if (enabled && !wasVisible.current && (!automatic || document.activeElement === document.body))
      closeButton.current?.focus({ preventScroll: true });
    wasVisible.current = enabled;
  }, [automatic, enabled]);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented
          && !(event.target instanceof Element && event.target.closest("[role=dialog][data-state=open], [role=menu]"))) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enabled, onClose]);

  const { name, title, glyph, kind, content } = describe(view, enabled, tableMonths);
  return (
    <aside className="resource-panel" hidden={hidden} aria-label={name} data-web={view.kind === "web" || undefined} data-figure={view.kind === "panel" || undefined}>
      <SurfaceEntrance animateIn={!automatic && view.kind !== "web"}>
        <div className="resource-title" ref={titleNode}>
          {glyph}<strong title={title}>{title}</strong>{kind && <small>{kind}</small>}
        </div>
        <div className="resource-panel-actions">
          {onLayout && <div className="preview-layout-actions" aria-label="预览布局">
            <Button variant="quiet" onClick={() => onLayout("compare")}>并排</Button>
            <Button variant="quiet" onClick={() => onLayout("stack")}>上下</Button>
            <Button variant="quiet" onClick={() => onLayout("temporary")}>只看预览</Button>
            <Button variant="quiet" onClick={() => onLayout("undo")}>恢复布局</Button>
          </div>}
          <Button ref={closeButton} variant="quiet" onClick={onClose} aria-label="收起" title="收起">
            <Icon name="collapse" size="toolbar" /><span>收起</span>
          </Button>
        </div>
      </SurfaceEntrance>
      {enabled && entryTrace && <ContentTransitionTrace key={entryTrace.key} trace={entryTrace} onDone={clearEntryTrace} />}
      <div className="resource-body">{view.kind === "web" ? <WebPreview id={id} url={view.url} enabled={enabled} />
        : view.kind === "panel" && panelOutlet ? <div className="preview-figure" ref={panelOutlet} />
        : view.kind === "resource" && /\.(csv|xlsx)$/i.test(view.resource.name)
          ? <div className="table-reading-results" data-combined={Boolean(response) || undefined}>{content}{response}</div> : content}</div>
    </aside>
  );
}
