import { ClosingChrome, EnteringRail, PreviewTitle, SurfaceEntrance, type MotionTraceRect } from "./design-system/SurfaceMotion";
import { WebPreview } from "./WebPreview";
import { webUrl } from "./webLink";
import { EvidenceDetails, type StructuredSnapshot, type EvidenceLocation } from "./StructuredWorkspace";
import type { WorkspaceProgress } from "./workspaceTask";
import { Component, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, ComponentPropsWithoutRef, ReactNode, RefObject } from "react";
import type { ChatSendResult, DiscoveryItem, Panel, ResourceReference, TimelineData } from "./client";
import { WorkbenchRows, type WorkbenchSnapshot } from "./DataWorkbench";
import { Discovery } from "./Discovery";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { panelKey, type PanelPreview } from "./panel/expand";
import { usePreviewLayout } from "./previewLayout";
import { ResourceContent } from "./ResourcePanel";
import { LazyPanelCard } from "./ReplyCard";
import { KindIcon, resourceKindLabel } from "./Resources";
import { resourceKey } from "./resource";
import { requiresDecision } from "./surfaceState";

type Surface =
  | { kind: "web"; key: string; url: string }
  | { kind: "resource"; key: string; resource: ResourceReference }
  | { kind: "panel"; key: string; panel: PanelPreview }
  | { kind: "workbench"; key: string; id: number }
  | { kind: "evidence"; key: string; id: number };

type Session = { id: number; view: Surface; automatic: boolean };
type Parked = { session: Session; origin: Origin | null; focused: boolean };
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
}

export function restoreReadingAnchor(thread: HTMLElement, anchor: ReadingAnchor) {
  const node = document.getElementById(anchor.id);
  if (!node || !thread.contains(node)) return false;
  thread.scrollTop += node.getBoundingClientRect().top - thread.getBoundingClientRect().top - anchor.offset;
  return true;
}

export function useWorkspaceSurfaces({
  root, thread, editor, restoreScroll, chatVisible, discoveryItems, discoveryAllowed,
}: {
  root: RefObject<HTMLDivElement | null>;
  thread: RefObject<HTMLElement | null>;
  editor: RefObject<HTMLTextAreaElement | null>;
  restoreScroll: RefObject<ReadingAnchor | null>;
  chatVisible: boolean;
  discoveryItems: DiscoveryItem[];
  discoveryAllowed: boolean;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [closing, setClosing] = useState<MotionTraceRect | null>(null);
  const finishClosing = useCallback(() => setClosing(null), []);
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
  const layout = usePreviewLayout(root, session !== null, captureLayoutAnchor,
    session?.view.kind === "evidence" || session?.view.kind === "workbench");
  const { show } = layout;

  const open = useCallback((view: Surface, focus = false, automatic = false) => {
    const visible = current.current;
    if (visible?.view.kind === view.kind && visible.view.key === view.key) {
      if (focus) show(true);
      return;
    }
    const active = document.activeElement;
    const trigger = active instanceof HTMLElement && Boolean(root.current?.contains(active) && !active.closest(".resource-panel")) ? active : null;
    const messageId = trigger?.closest('article[id^="msg-"]')?.id ?? null;
    const scroll = thread.current;
    const bounds = !automatic && trigger && scroll?.contains(trigger) ? trigger.getBoundingClientRect() : null;
    const viewport = bounds && scroll?.getBoundingClientRect();
    const keepTriggerVisible = Boolean(bounds && viewport && bounds.height > 0
      && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom);
    if (!visible) {
      origin.current = { anchor: readAnchor(thread.current), trigger, messageId, keepTriggerVisible, key: view.key };
    } else if (trigger && origin.current) {
      // Replacements share the entry's reading anchor but can have a different trigger.
      origin.current = { ...origin.current, trigger, messageId, keepTriggerVisible, key: view.key };
    }
    returnTo.current = null;
    setClosing(null);
    show(focus);
    const next = { id: ++sequence.current, view, automatic };
    current.current = next;
    setSession(next);
  }, [show, thread, root]);

  const close = useCallback((expected: Session) => {
    if (current.current !== expected) return;
    invalidatePresentation();
    const frame = root.current?.querySelector(".resource-panel:not([hidden]) > header");
    const bounds = frame?.getBoundingClientRect();
    if (bounds?.width && bounds.height && expected.view.kind !== "web") {
      setClosing({top: bounds.top, left: bounds.left, width: bounds.width, height: bounds.height});
    }
    captureLayoutAnchor();
    restoreScroll.current = origin.current?.anchor ?? restoreScroll.current;
    returnTo.current = origin.current;
    origin.current = null;
    current.current = null;
    setSession(null);
  }, [captureLayoutAnchor, restoreScroll, invalidatePresentation, root]);

  function pausePreview() {
    if (!current.current) return;
    invalidatePresentation();
    captureLayoutAnchor();
    parkedRef.current = { session: current.current, origin: origin.current,
      focused: layout.layout === "focus" && !layout.narrow };
    setParked(current.current);
    origin.current = null;
    returnTo.current = null;
    current.current = null;
    setSession(null);
  }

  function discardParked() {
    parkedRef.current = null;
    setParked(null);
  }

  function resumePreview() {
    const pending = parkedRef.current;
    if (!pending) return;
    invalidatePresentation();
    show(pending.focused);
    origin.current = pending.origin;
    returnTo.current = null;
    current.current = pending.session;
    // Keep the original key so even embedded document controls are not remounted.
    setSession(pending.session);
    discardParked();
  }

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

  const openWeb = useCallback((href: string) => {
    const url = webUrl(href);
    if (!url) return;
    invalidatePresentation();
    open({ kind: "web", key: url, url });
  }, [open, invalidatePresentation]);
  const openResource = useCallback((resource: ResourceReference, presentation?: "focus", automatic = false) => {
    invalidatePresentation();
    open({ kind: "resource", key: resourceKey(resource), resource }, presentation === "focus", automatic);
  }, [open, invalidatePresentation]);
  const openPanel = useCallback((part: Panel, messageId: number, block?: number) => {
    if (messageId <= 0) return;
    invalidatePresentation();
    open({ kind: "panel", key: panelKey(messageId, part.title, block), panel: { part, messageId, block } });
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
      panel: { part, messageId: entry.message, block: entry.block } }, false, true);
  }, [open, invalidatePresentation]);
  const openWorkbench = useCallback((id: number, ticket?: number) => {
    if (ticket !== undefined && (ticket !== intent.current
        || (current.current && current.current.view.kind !== "workbench"))) return;
    if (!Number.isSafeInteger(id) || id <= 0) return;
    invalidatePresentation();
    open({ kind: "workbench", key: `workbench-${id}`, id }, false, ticket !== undefined);
  }, [open, invalidatePresentation]);
  const openEvidence = useCallback((id: number) => {
    if (!Number.isSafeInteger(id) || id < 1) return;
    invalidatePresentation();
    open({ kind: "evidence", key: `evidence-${id}`, id });
  }, [open, invalidatePresentation]);
  const toggle = useCallback(() => {
    invalidatePresentation();
    layout.toggle();
  }, [invalidatePresentation, layout.toggle]);
  const panelPreview = useMemo(() => ({
    open: session?.view.kind === "panel" ? session.view.panel : null,
    show: openPanel,
    narrow: layout.narrow,
  }), [session, openPanel, layout.narrow]);
  const closeVisible = useMemo(() => session ? () => close(session) : undefined, [close, session]);

  return {
    layout,
    session, parked, closing, finishClosing, pausePreview, resumePreview, discardParked,
    discoveryItems,
    discoveryVisible: discoveryAllowed && chatVisible && !session && discoveryItems.length > 0,
    panelPreview,
    resourcePreview: session?.view.kind === "resource" ? session.view.key : null,
    openResource, openWeb,
    openWorkbench,
    openEvidence,
    evidenceId: session?.view.kind === "evidence" ? session.view.id : undefined,
    workbenchId: session?.view.kind === "workbench" ? session.view.id : undefined,
    invalidatePresentation, isPresentationCurrent,
    presentPanel,
    toggle,
    closeVisible,
  };
}

type WorkspaceLayoutProps = ComponentPropsWithoutRef<"div"> & {
  root: RefObject<HTMLDivElement | null>;
  thread: RefObject<HTMLElement | null>;
  editor: RefObject<HTMLTextAreaElement | null>;
  showDiscovery: boolean;
  showProgress: boolean;
  rightLayout: "closed" | "split" | "focus";
  dialogOpen: boolean;
  followTail: RefObject<boolean>;
};

/** 在网格改变前保留阅读位置，不重建对话。右侧预览的定位由同一宿主的显式打开/关闭路径处理。 */
export class WorkspaceLayout extends Component<WorkspaceLayoutProps> {
  private beforeDialog: HTMLElement | null = null;

  getSnapshotBeforeUpdate(previous: WorkspaceLayoutProps) {
    if (!previous.dialogOpen && this.props.dialogOpen) {
      const focused = document.activeElement;
      this.beforeDialog = focused instanceof HTMLElement && this.props.root.current?.contains(focused)
        ? focused : null;
    }
    if (previous.showDiscovery === this.props.showDiscovery && previous.showProgress === this.props.showProgress
        || previous.rightLayout === "focus" || this.props.rightLayout === "focus") return null;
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
    const { thread, editor, dialogOpen, showDiscovery, showProgress, rightLayout, root } = this.props;
    if (_previous.dialogOpen && !dialogOpen) {
      const prior = this.beforeDialog;
      this.beforeDialog = null;
      const fallback = rightLayout === "focus" ? root.current?.querySelector<HTMLButtonElement>(".resource-panel button[aria-label='关闭']") : editor.current;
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
    const { root, thread, editor, showDiscovery, showProgress, rightLayout, dialogOpen, followTail, ...props } = this.props;
    return <div {...props} ref={root} data-discovery-visible={showDiscovery || undefined} data-workspace-progress={showProgress || undefined} data-preview-layout={rightLayout} />;
  }
}

export function WorkspaceRail({host, visible, discovery, progress}: {
  host: ReturnType<typeof useWorkspaceSurfaces>;
  visible: boolean;
  discovery: Omit<ComponentProps<typeof Discovery>, "items">;
  progress: WorkspaceProgress[];
}) {
  const pendingDismiss = useRef<{rect: MotionTraceRect; at: number} | null>(null);
  const [closed, setClosed] = useState<MotionTraceRect | null>(null);
  const finish = useCallback(() => setClosed(null), []);
  useLayoutEffect(() => {
    if (host.discoveryVisible) {
      setClosed(null);
    } else if (pendingDismiss.current) {
      const {rect, at} = pendingDismiss.current;
      pendingDismiss.current = null;
      if (visible && !progress.length && !host.session && performance.now() - at < 1800) setClosed(rect);
    }
  }, [host.discoveryVisible, host.session, progress.length, visible]);
  if (!visible) return null;
  return progress.length > 0
    ? <EnteringRail className="workspace-progress" aria-label="任务进度">
        <h2>任务进度</h2>
        <ul>{progress.map(item => <li key={item.key} data-task-key={item.key} data-task-version={item.version}>
          <strong title={item.title}>{item.title}</strong><small>{item.detail}</small>
        </li>)}</ul>
      </EnteringRail>
    : host.discoveryVisible ? <Discovery items={host.discoveryItems} {...discovery} onDismiss={id => {
        if (id === undefined || host.discoveryItems.length === 1) {
          const bounds = document.querySelector(".discovery-panel")?.getBoundingClientRect();
          if (bounds?.width && bounds.height) pendingDismiss.current = {
            rect: {top:bounds.top,left:bounds.left,width:bounds.width,height:bounds.height}, at:performance.now(),
          };
        }
        discovery.onDismiss(id);
      }} /> : closed ? <ClosingChrome rect={closed} edge="left" onDone={finish} /> : null;
}

export function WorkspaceSurfaces({ host, visible, enabled, workbench, structured, evidenceRow, onOpenEvidence, sourceMatches, onCloseSource }: {
  host: ReturnType<typeof useWorkspaceSurfaces>;
  visible: boolean;
  enabled: boolean;
  workbench: (id: number) => WorkbenchSnapshot | undefined;
  structured: (id: number) => StructuredSnapshot | undefined;
  evidenceRow?: string;
  sourceMatches: boolean;
  onCloseSource: () => void;
  onOpenEvidence: (entry: EvidenceLocation) => void;
}) {
  const { session, parked, layout, closeVisible } = host;
  return <>
    {visible && !session && host.closing && <ClosingChrome rect={host.closing} edge="right" onDone={host.finishClosing} />}
    {[parked, session].flatMap(frame => {
      if (!frame) return [];
      const active = frame === session;
      const rows = frame.view.kind === "workbench" ? workbench(frame.view.id) : undefined;
      const evidence = frame.view.kind === "evidence" ? structured(frame.view.id) : undefined;
      return <SurfaceFrame key={frame.id} id={frame.id} view={frame.view} hidden={!active || !visible}
        enabled={active && enabled} focused={active && layout.layout === "focus"}
        onClose={() => { if (active) { if (sourceMatches) onCloseSource(); else closeVisible?.(); } }}
        automatic={frame.automatic} onToggle={active && !layout.narrow && frame.view.kind !== "workbench" && frame.view.kind !== "evidence" ? host.toggle : undefined}
        workbenchView={evidence
          ? <EvidenceDetails snapshot={evidence} rowKey={evidenceRow} onOpen={onOpenEvidence} />
          : rows ? <WorkbenchRows snapshot={rows} /> : undefined}
      />;
    })}
  </>;
}

function describe(view: Surface): {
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
      content: <ResourceContent resource={resource} />,
    };
  }
  if (view.kind === "evidence") return {
    name: "分析依据", title: "原始依据",
    content: <p className="resource-loading" role="status">正在恢复依据…</p>,
  };
  if (view.kind === "workbench") return {
    name: "数据原始记录", title: "原始数据",
    content: <p className="resource-loading" role="status">正在恢复分析…</p>,
  };
  if (view.kind === "web") return {
    name: "网页预览", title: "网页预览", content: null,
  };
  const { part, messageId, block } = view.panel;
  return {
    name: `${part.title} 面板`, title: part.title,
    content: <div className="preview-figure">
      <Suspense fallback={<p className="resource-loading" role="status">正在加载面板…</p>}>
        <LazyPanelCard part={part} messageId={messageId} block={block} side />
      </Suspense>
    </div>,
  };
}

function SurfaceFrame({ id, view, enabled, hidden, focused, automatic, onClose, onToggle, workbenchView }: {
  id: number;
  view: Surface;
  enabled: boolean;
  hidden: boolean;
  focused: boolean;
  automatic: boolean;
  onClose: () => void;
  onToggle?: () => void;
  workbenchView?: ReactNode;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const initial = !mounted.current;
    mounted.current = true;
    if (!enabled) return;
    const active = document.activeElement;
    if ((initial && !automatic)
        || (focused && (initial || active === document.body || active?.closest("[hidden]"))))
      closeButton.current?.focus({ preventScroll: true });
  }, [automatic, enabled, focused]);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented
          && !(event.target instanceof Element && event.target.closest("[role=dialog][data-state=open], [role=menu]"))) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enabled, onClose]);

  const { name, title, glyph, kind, content } = describe(view);
  const label = focused ? "恢复分栏" : "全宽预览";
  return (
    <aside className="resource-panel" hidden={hidden} aria-label={name} data-web={view.kind === "web" || undefined} data-figure={view.kind === "panel" || undefined} data-workbench={view.kind === "workbench" || undefined} data-evidence={view.kind === "evidence" || undefined} inert={view.kind === "workbench" && !enabled}>
      <SurfaceEntrance animateIn={!automatic && view.kind !== "web"}>
        <PreviewTitle id={id} full={focused}>
          {glyph}<strong title={title}>{title}</strong>{kind && <small>{kind}</small>}
        </PreviewTitle>
        <div className="resource-panel-actions">
          {onToggle && <Button variant="quiet" onClick={onToggle} aria-label={label} title={label}>
            <Icon name={focused ? "collapse" : "expand"} size="toolbar" /><span>{label}</span>
          </Button>}
          <Button ref={closeButton} variant="quiet" onClick={onClose} aria-label="关闭" title="关闭">
            <Icon name="close" size="toolbar" /><span>关闭</span>
          </Button>
        </div>
      </SurfaceEntrance>
      <div className="resource-body">{view.kind === "web" ? <WebPreview id={id} url={view.url} enabled={enabled} /> : view.kind === "workbench" || view.kind === "evidence" ? workbenchView ?? content : content}</div>
    </aside>
  );
}
