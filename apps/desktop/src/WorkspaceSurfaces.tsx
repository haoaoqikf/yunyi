import { ContentTransitionTrace, EnteringRail, SurfaceEntrance, type MotionRect, type SharedContentTrace } from "./design-system/SurfaceMotion";
import { WebPreview } from "./WebPreview";
import { webUrl } from "./webLink";
import {boundedShare, editLayout, initialLayout, type ContentTarget, type LayoutEdit, type Placement, type PreviewLayout} from "./contentNavigation";
import type { WorkspaceProgress } from "./workspaceTask";
import { Component, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentPropsWithoutRef, ReactNode, RefObject } from "react";
import type { ChatSendResult, Panel, ResourceReference, TimelineData } from "./client";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { panelKey, type PanelPreview } from "./panel/expand";
import { ResourceContent } from "./ResourcePanel";
import { LazyPanelCard } from "./ReplyCard";
import { KindIcon, resourceKindLabel } from "./Resources";
import { resourceKey } from "./resource";
import { requiresDecision } from "./surfaceState";

type Surface =
  | { kind: "web"; key: string; url: string }
  | { kind: "resource"; key: string; resource: ResourceReference }
  | { kind: "panel"; key: string; panel: PanelPreview };

type Session = { id: number; view: Surface; automatic: boolean; entry?: MotionRect };

function visibleRect(node: Element | null | undefined): MotionRect | undefined {
  const r = node?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight
    ? {x:r.x, y:r.y, width:r.width, height:r.height} : undefined;
}
type Parked = { session: Session; origin: Origin | null };
export type ReadingAnchor = { id: string; offset: number };

export function readAnchor(thread: HTMLElement | null): ReadingAnchor | null {
  if (!thread || thread.closest("[hidden]")) return null;
  const top = thread.getBoundingClientRect().top;
  const node = Array.from(thread.querySelectorAll<HTMLElement>('article[id^="msg-"]'))
    .find(message => message.getBoundingClientRect().bottom > top);
  return node ? { id: node.id, offset: node.getBoundingClientRect().top - top } : null;
}

interface Origin {
  anchor: ReadingAnchor | null;
  trigger: HTMLElement | null;
  messageId: string | null;
  keepTriggerVisible: boolean;
  key: string;
  entry?: MotionRect;
}

export function restoreReadingAnchor(thread: HTMLElement, anchor: ReadingAnchor) {
  const node = document.getElementById(anchor.id);
  if (!node || !thread.contains(node)) return false;
  thread.scrollTop += node.getBoundingClientRect().top - thread.getBoundingClientRect().top - anchor.offset;
  return true;
}

export function useWorkspaceSurfaces({
  root, thread, editor, restoreScroll, chatVisible,
}: {
  root: RefObject<HTMLDivElement | null>;
  thread: RefObject<HTMLElement | null>;
  editor: RefObject<HTMLTextAreaElement | null>;
  restoreScroll: RefObject<ReadingAnchor | null>;
  chatVisible: boolean;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [layouts, setLayouts] = useState<ReadonlyMap<number, {now:PreviewLayout; past:PreviewLayout[]}>>(new Map());
  const layout = session ? layouts.get(session.id)?.now ?? initialLayout : initialLayout;
  const [recent, setRecent] = useState<Session[]>([]);
  const cached = useRef<Session[]>([]);
  const parents = useRef<(Parked & { trigger: HTMLElement | null })[]>([]);
  const parentFocus = useRef<{ id: number; trigger: HTMLElement } | null>(null);
  const [returnTrace, setReturnTrace] = useState<SharedContentTrace | null>(null);
  const clearReturnTrace = useCallback(() => setReturnTrace(null), []);
  const [panelOutlet, setPanelOutlet] = useState<HTMLDivElement | null>(null);
  const current = useRef<Session | null>(null);
  const parkedRef = useRef<Parked | null>(null);
  const [parked, setParked] = useState<Session | null>(null);
  const origin = useRef<Origin | null>(null);
  const returnTo = useRef<Origin | null>(null);
  const sequence = useRef(0);
  // Tickets are local UI intent, not persistent business state or model input.
  const intent = useRef(0);
  const invalidatePresentation = useCallback(() => ++intent.current, []);
  const isPresentationCurrent = useCallback((ticket: number) => ticket === intent.current, []);
  const captureLayoutAnchor = useCallback(() => {
    restoreScroll.current = readAnchor(thread.current) ?? restoreScroll.current;
  }, [restoreScroll, thread]);
  const remember = useCallback((frame: Session) => {
    // Bounded live sessions; durable data and supported view state are stored separately.
    if (frame.view.kind === "panel") return;
    cached.current = [...cached.current.filter(item => item.view.key !== frame.view.key), frame].slice(-3);
    setRecent(cached.current);
  }, []);

  const open = useCallback((view: Surface, automatic = false, placement?:Placement, retainCurrent=false, opener?:HTMLElement|null) => {
    const visible = current.current;
    if (visible?.view.kind === view.kind && visible.view.key === view.key) {
      if (placement && !automatic) setLayouts(previous => {
        const before = previous.get(visible.id) ?? {now:initialLayout,past:[]};
        if (before.now.placement === placement) return previous;
        return new Map(previous).set(visible.id,{now:{...before.now,placement},past:[...before.past,before.now].slice(-12)});
      });
      return;
    }
    parentFocus.current = null;
    const active = opener ?? document.activeElement;
    const parentTrigger = active instanceof HTMLElement && active.closest(".resource-panel:not([hidden])") ? active : null;
    const trigger = active instanceof HTMLElement && Boolean(root.current?.contains(active) && !active.closest(".resource-panel")) ? active : null;
    const entry = !automatic && visibleRect(trigger) || undefined;
    setReturnTrace(null);
    const messageId = trigger?.closest('article[id^="msg-"]')?.id ?? null;
    const scroll = thread.current;
    if (!visible) parents.current = [];
    const bounds = !automatic && trigger && scroll?.contains(trigger) ? trigger.getBoundingClientRect() : null;
    const viewport = bounds && scroll?.getBoundingClientRect();
    const keepTriggerVisible = Boolean(bounds && viewport && bounds.height > 0
      && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom);
    if (!visible) {
      origin.current = { anchor: readAnchor(thread.current), trigger, messageId, keepTriggerVisible, key: view.key, entry };
    } else {
      remember(visible);
      if (retainCurrent || parentTrigger)
        parents.current = [...parents.current.filter(item => item.session.view.key !== view.key),
          {session:visible, origin:origin.current, trigger:parentTrigger}].slice(-2);
      else parents.current = [];
      if (trigger && origin.current)
        origin.current = { ...origin.current, trigger, messageId, keepTriggerVisible, key: view.key, entry };
    }
    returnTo.current = null;
    const reusable = cached.current.find(frame => frame.view.kind === view.kind && frame.view.key === view.key)
      ?? (parkedRef.current?.session.view.key === view.key ? parkedRef.current.session : undefined);
    const next = { id: reusable?.id ?? ++sequence.current, view, automatic, entry };
    if (parkedRef.current?.session.id === next.id) {
      parkedRef.current = null;
      setParked(null);
    }
    current.current = next;
    if (placement) setLayouts(previous => {
      const before = previous.get(next.id);
      const bounded = new Map([...previous].slice(-7));
      return bounded.set(next.id,{now:{...(before?.now ?? initialLayout),placement},
        past:before ? [...before.past,before.now].slice(-12) : []});
    });
    setSession(next);
  }, [remember, root, thread]);

  const close = useCallback((expected: Session) => {
    if (current.current !== expected) return;
    invalidatePresentation();
    remember(expected);
    const previous = parents.current.pop();
    if (previous) {
      parentFocus.current = previous.trigger ? { id: previous.session.id, trigger: previous.trigger } : null;
      origin.current = previous.origin;
      current.current = previous.session;
      setSession(previous.session);
      return;
    }
    const from = visibleRect(root.current?.querySelector(".resource-panel:not([hidden]) .resource-title"));
    if (from && origin.current?.entry && expected.view.kind !== "web")
      setReturnTrace({from, to: origin.current.entry, key: expected.id});
    // In a split view the reader may have moved since opening the preview.
    // Keep that newer place; a hidden base will still fall back to its saved anchor.
    const latest = readAnchor(thread.current);
    const saved = origin.current;
    returnTo.current = saved && latest ? { ...saved, anchor: latest, keepTriggerVisible: false } : saved;
    restoreScroll.current = latest ?? saved?.anchor ?? restoreScroll.current;
    origin.current = null;
    current.current = null;
    setSession(null);
  }, [restoreScroll, invalidatePresentation, remember, root, thread]);

  function pausePreview() {
    if (!current.current) return;
    invalidatePresentation();
    captureLayoutAnchor();
    restoreScroll.current = origin.current?.anchor ?? restoreScroll.current;
    returnTo.current = origin.current;
    parkedRef.current = { session: current.current, origin: origin.current };
    setParked(current.current);
    origin.current = null;
    current.current = null;
    setSession(null);
  }

  function returnToStream() {
    parents.current = [];
    if (current.current) close(current.current);
  }

  function discardParked() {
    if (parkedRef.current) remember(parkedRef.current.session);
    parkedRef.current = null;
    setParked(null);
  }

  function resumePreview() {
    const pending = parkedRef.current;
    if (!pending) return;
    invalidatePresentation();
    if (current.current) remember(current.current);
    origin.current = pending.origin;
    returnTo.current = null;
    current.current = pending.session;
    setSession(pending.session);
    discardParked();
  }

  useLayoutEffect(() => {
    const focus = parentFocus.current;
    parentFocus.current = null;
    // Wait until the returned content is visible and its normal entry focus has run.
    if (focus && focus.id === session?.id && focus.trigger.isConnected &&
        !focus.trigger.closest("[hidden], [inert]")) focus.trigger.focus({ preventScroll: true });
  }, [session]);

  useLayoutEffect(() => {
    if (session || !chatVisible || !returnTo.current) return;
    const { anchor, trigger, key, messageId, keepTriggerVisible } = returnTo.current;
    returnTo.current = null;
    const message = messageId ? document.getElementById(messageId) : thread.current;
    const restored = Array.from(message?.querySelectorAll<HTMLElement>("[data-preview-trigger]") ?? [])
      .find(item => item.dataset.previewTrigger === key);
    const source = trigger?.isConnected ? trigger : restored;
    (source ?? editor.current)?.focus({ preventScroll: true });
    const scroll = thread.current;
    if (!anchor || !scroll) return;
    // Inline content replaces its preview stub here. Do not let the browser's
    // automatic anchor fight the one captured immediately before opening.
    const previous = scroll.style.overflowAnchor;
    let restoringAnchor = true;
    scroll.style.overflowAnchor = "none";
    const focusedOrigin = keepTriggerVisible && source && scroll.contains(source)
      && document.activeElement === source ? source : null;
    const restore = () => {
      if (current.current || scroll.closest("[hidden]")) return;
      if (restoringAnchor) restoreReadingAnchor(scroll, anchor);
      // The relaxed phase only keeps the same, still-focused control visible.
      // A lazy chart can reflow after the original reading anchor has settled.
      if (!focusedOrigin || document.activeElement !== focusedOrigin || !scroll.contains(focusedOrigin)) return;
      const bounds = focusedOrigin.getBoundingClientRect();
      const viewport = scroll.getBoundingClientRect();
      const inset = 4; // leave room for the keyboard focus ring
      if (bounds.top < viewport.top + inset)
        scroll.scrollTop += bounds.top - viewport.top - inset;
      else if (bounds.bottom > viewport.bottom - inset)
        scroll.scrollTop += bounds.bottom - viewport.bottom + inset;
    };
    const endAnchorRestore = () => {
      if (!restoringAnchor) return;
      restoringAnchor = false;
      scroll.style.overflowAnchor = previous;
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(restore);
    observer?.observe(scroll);
    for (const child of scroll.children) observer?.observe(child);
    restore();
    const frame = requestAnimationFrame(restore);
    const cleanup = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      observer?.disconnect();
      endAnchorRestore();
      scroll.removeEventListener("wheel", cleanup);
      document.removeEventListener("pointerdown", cleanup, true);
      document.removeEventListener("keydown", cleanup, true);
      focusedOrigin?.removeEventListener("blur", cleanup);
    };
    const timer = setTimeout(() => {
      endAnchorRestore();
      if (!focusedOrigin || document.activeElement !== focusedOrigin) cleanup();
      else restore();
    }, 350);
    scroll.addEventListener("wheel", cleanup, { passive: true });
    document.addEventListener("pointerdown", cleanup, true);
    document.addEventListener("keydown", cleanup, true);
    focusedOrigin?.addEventListener("blur", cleanup);
    return cleanup;
  }, [chatVisible, editor, session, thread]);

  const openContent = useCallback((target:ContentTarget, placement?:Placement, automatic = false, retainCurrent = false) => {
    if (target.kind === "web") {
      const url = webUrl(target.url);
      if (!url) return;
      invalidatePresentation();
      open({kind:"web",key:url,url},automatic,placement,retainCurrent);
    } else {
      invalidatePresentation();
      open({kind:"resource",key:resourceKey(target.resource),resource:target.resource},automatic,placement,retainCurrent);
    }
  }, [invalidatePresentation, open]);
  const openWeb = useCallback((url:string) => openContent({kind:"web",url},"temporary"), [openContent]);
  const openResource = useCallback((resource:ResourceReference,automatic = false) =>
    openContent({kind:"resource",resource},"temporary",automatic),[openContent]);
  const changeLayout = useCallback((edit:LayoutEdit | number) => {
    const active = current.current;
    if (!active) return;
    invalidatePresentation();
    if (edit === "temporary" && origin.current) {
      const latest = readAnchor(thread.current);
      if (latest) origin.current = { ...origin.current, anchor: latest, keepTriggerVisible: false };
    }
    setLayouts(previous => {
      const before = previous.get(active.id) ?? {now:initialLayout,past:[]};
      const now = typeof edit === "number" ? {...before.now,share:boundedShare(edit)}
        : edit === "undo" ? before.past.at(-1) : editLayout(before.now,edit);
      if (!now || now.placement === before.now.placement && now.share === before.now.share) return previous;
      return new Map(previous).set(active.id,{now,past:edit === "undo" ? before.past.slice(0,-1)
        : [...before.past,before.now].slice(-12)});
    });
  }, [invalidatePresentation, thread]);
  const openPanel = useCallback((part: Panel, messageId: number, block?: number, opener?: HTMLElement | null) => {
    if (messageId <= 0) return;
    invalidatePresentation();
    open({ kind: "panel", key: panelKey(messageId, part.title, block), panel: { part, messageId, block } },false,undefined,false,opener);
  }, [open, invalidatePresentation]);
  const presentPanel = useCallback((ticket: number, result: ChatSendResult | undefined, timeline: TimelineData | undefined) => {
    if (ticket !== intent.current || !result || !timeline || timeline.newer) return;
    const entry = result.presentation;
    if (!entry || entry.kind !== "panel" || !Number.isSafeInteger(entry.message) || entry.message <= 0
        || !Number.isSafeInteger(entry.block) || entry.block < 0 || typeof entry.title !== "string") return;
    const latest = timeline.messages.filter(message => message.role === "用户").at(-1);
    if (latest?.id !== result.id || (timeline.surfaces ?? []).some(requiresDecision)) return;
    const source = timeline.messages.find(message => message.id === entry.message && message.role === "云仪" && message.status === "完成");
    const part = source?.detail.components?.[entry.block];
    if (!part || part.title !== entry.title) return;
    invalidatePresentation();
    open({ kind: "panel", key: panelKey(entry.message, part.title, entry.block),
      panel: { part, messageId: entry.message, block: entry.block } }, true);
  }, [open, invalidatePresentation]);
  const panelPreview = useMemo(() => ({
    open: session?.view.kind === "panel" ? session.view.panel : null,
    outlet: panelOutlet,
    show: openPanel,
  }), [session, panelOutlet, openPanel]);
  const closeVisible = useMemo(() => session ? () => close(session) : undefined, [close, session]);
  return {
    session, parked, recent, returnTrace, clearReturnTrace, pausePreview, returnToStream, resumePreview, discardParked, setPanelOutlet,
    panelPreview,
    resourcePreview: session?.view.kind === "resource" ? session.view.key : null,
    openResource, openWeb, openContent, layout, changeLayout,
    invalidatePresentation, isPresentationCurrent, presentPanel, closeVisible,
  };
}

type WorkspaceLayoutProps = ComponentPropsWithoutRef<"div"> & {
  root: RefObject<HTMLDivElement | null>;
  thread: RefObject<HTMLElement | null>;
  editor: RefObject<HTMLTextAreaElement | null>;
  showDiscovery: boolean;
  showProgress: boolean;
  expanded: boolean;
  dialogOpen: boolean;
  followTail: RefObject<boolean>;
};

/** 上下文卡片增减时保留阅读位置；展开与收起由内容宿主处理。 */
export class WorkspaceLayout extends Component<WorkspaceLayoutProps> {
  private beforeDialog: HTMLElement | null = null;

  getSnapshotBeforeUpdate(previous: WorkspaceLayoutProps) {
    if (!previous.dialogOpen && this.props.dialogOpen) {
      const focused = document.activeElement;
      this.beforeDialog = focused instanceof HTMLElement && this.props.root.current?.contains(focused)
        ? focused : null;
    }
    if (previous.showDiscovery === this.props.showDiscovery && previous.showProgress === this.props.showProgress
        || previous.expanded || this.props.expanded) return null;
    const thread = this.props.thread.current;
    if (!thread || thread.closest("[hidden]")) return null;
    return {
      anchor: readAnchor(thread),
      tail: this.props.followTail.current,
      discoveryFocused: Boolean(document.activeElement?.closest(".discovery-panel, .workspace-progress")),
    };
  }

  componentDidUpdate(_previous: WorkspaceLayoutProps, _state: unknown,
    saved: ReturnType<WorkspaceLayout["getSnapshotBeforeUpdate"]>) {
    const { thread, editor, dialogOpen, showDiscovery, showProgress, expanded, root } = this.props;
    if (_previous.dialogOpen && !dialogOpen) {
      const prior = this.beforeDialog;
      this.beforeDialog = null;
      const fallback = expanded ? root.current?.querySelector<HTMLButtonElement>(".resource-panel:not([hidden]) button[aria-label='收起']") : editor.current;
      (prior?.isConnected && !prior.closest("[hidden]") ? prior : fallback)?.focus({ preventScroll: true });
    }
    if (!saved) return;
    const scroll = thread.current;
    if (scroll && !scroll.closest("[hidden]")) {
      if (saved.tail) scroll.scrollTop = scroll.scrollHeight;
      else if (saved.anchor) restoreReadingAnchor(scroll, saved.anchor);
    }
    if (!showDiscovery && !showProgress && !dialogOpen && saved.discoveryFocused && !editor.current?.closest("[hidden]"))
      editor.current?.focus({ preventScroll: true });
  }

  render() {
    const { root, thread, editor, showDiscovery, showProgress: _showProgress, expanded, dialogOpen, followTail, ...props } = this.props;
    return <div {...props} ref={root} data-discovery-visible={showDiscovery || undefined} data-content-mode={expanded ? "expanded" : "inline"} />;
  }
}

export function WorkspaceProgressSummary({ progress }: {progress: WorkspaceProgress[]}) {
  if (!progress.length) return null;
  return <EnteringRail className="workspace-progress" aria-label="任务进度">
    <h2>任务进度</h2>
    <ul>{progress.map(item => <li key={item.key} data-task-key={item.key} data-task-version={item.version}>
      <strong title={item.title}>{item.title}</strong><small>{item.detail}</small>
    </li>)}</ul>
  </EnteringRail>;
}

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
      content: <ResourceContent resource={resource} active={enabled} tableMonths={tableMonths} />,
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
