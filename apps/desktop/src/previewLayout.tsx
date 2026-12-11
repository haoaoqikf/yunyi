import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup, type GroupImperativeHandle, type Layout } from "./design-system/components/ui/resizable";

const DEFAULT_SPLIT = .44;
const INSPECTION_SPLIT = .64;
const STORAGE_KEY = "yunyi.preview-split";
const INSPECTION_STORAGE_KEY = "yunyi.inspection-split";
const MIN_PANE = 360;
const DIVIDER = 10;
const NARROW = 760;
const chatId = "yunyi-chat-side";
const previewId = "yunyi-preview-side";

function preference(key: string, fallback: number) {
  try {
    const stored = Number(localStorage.getItem(key));
    return stored > 0 && stored < 1 ? stored : fallback;
  } catch { return fallback; }
}

function remember(key: string, ratio: number) {
  try { localStorage.setItem(key, String(ratio)); } catch { /* Display still works without storage. */ }
}

function distribution(ratio: number): Layout {
  return { [chatId]: ratio * 100, [previewId]: (1 - ratio) * 100 };
}

export function usePreviewLayout(
  root: RefObject<HTMLDivElement | null>,
  open: boolean,
  beforeChange: () => void,
  inspecting: boolean,
) {
  const [width, setWidth] = useState(() => window.innerWidth);
  const [railWidth, setRailWidth] = useState(0);
  const [preferred, setPreferred] = useState(() => ({
    [STORAGE_KEY]: preference(STORAGE_KEY, DEFAULT_SPLIT),
    [INSPECTION_STORAGE_KEY]: preference(INSPECTION_STORAGE_KEY, INSPECTION_SPLIT),
  }));
  const key = inspecting ? INSPECTION_STORAGE_KEY : STORAGE_KEY;
  const defaultRatio = inspecting ? INSPECTION_SPLIT : DEFAULT_SPLIT;
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [resizeRatio, setResizeRatio] = useState<number>();
  const measured = useRef(width);
  const pointer = useRef<number | null>(null);
  const group = useRef<GroupImperativeHandle>(null);

  const narrow = width <= NARROW || width - railWidth < MIN_PANE * 2 + DIVIDER;
  const layout: "closed" | "focus" | "split" = !open ? "closed" : narrow || focused ? "focus" : "split";
  const preferredLayout = useMemo(() => distribution(preferred[key]), [key, preferred]);

  useLayoutEffect(() => {
    const host = root.current;
    if (!host) return;
    const measure = () => {
      const next = host.getBoundingClientRect().width || window.innerWidth;
      setRailWidth(host.querySelector(":scope > .workspace-progress")?.getBoundingClientRect().width ?? 0);
      if (next !== measured.current) {
        if (open && layout === "split") beforeChange();
        measured.current = next;
        setWidth(next);
      }
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(host);
    const children = new MutationObserver(measure);
    children.observe(host, { childList: true });
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      children.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [beforeChange, layout, open, root]);
  useLayoutEffect(() => {
    if (layout !== "split") {
      pointer.current = null;
      setDragging(false);
      setResizeRatio(undefined);
      return;
    }
    group.current?.setLayout(preferredLayout);
  }, [layout, preferredLayout]);

  useLayoutEffect(() => {
    const end = (event: PointerEvent) => {
      if (pointer.current !== event.pointerId) return;
      pointer.current = null;
      setDragging(false);
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, []);

  const show = useCallback((initialFocus = false) => {
    beforeChange();
    setFocused(initialFocus);
  }, [beforeChange]);
  const toggle = useCallback(() => {
    beforeChange();
    setFocused(value => !value);
  }, [beforeChange]);

  function saveRatio(ratio: number) {
    if (ratio <= 0 || ratio >= 1 || !Number.isFinite(ratio)) return;
    remember(key, ratio);
    setPreferred(previous => previous[key] === ratio ? previous : { ...previous, [key]: ratio });
  }

  return { layout, narrow, dragging, show, toggle, group, beforeChange, preferredLayout,
    splitRatio: layout === "split" ? (resizeRatio ?? preferred[key]) : null,
    announce: (next: Layout) => { if (layout === "split" && next[chatId]) setResizeRatio(next[chatId] / 100); },
    save: (next: Layout) => { if (layout === "split") saveRatio(next[chatId] / 100); },
    reset: () => { beforeChange(); saveRatio(defaultRatio); group.current?.setLayout(distribution(defaultRatio)); },
    start: (id: number) => { beforeChange(); pointer.current = id; setDragging(true); },
  };
}

/**
 * Keep the chat and preview in the exact same React subtree during drawer, full-width and split
 * transitions. In the two non-split modes the wrappers disappear only from CSS layout.
 */
export function PreviewSplit({layout, visible, chat, preview}: {
  layout: ReturnType<typeof usePreviewLayout>; visible: boolean; chat: ReactNode; preview: ReactNode;
}) {
  const split = visible && layout.layout === "split";
  return <ResizablePanelGroup className="preview-split" data-split={split || undefined}
    groupRef={layout.group} defaultLayout={layout.preferredLayout} disabled={!split}
    onLayoutChange={layout.announce} onLayoutChanged={(next, meta) => {
      if (meta.isUserInteraction) layout.save(meta.requestedLayout ?? next);
    }}>
    <ResizablePanel key="chat" id={chatId} className="split-pane" minSize={split ? `${MIN_PANE}px` : 0}>
      {chat}
    </ResizablePanel>
    {split && <ResizableHandle key="divider" id="yunyi-preview-separator" disableDoubleClick
      aria-label="调整对话与预览宽度" className="preview-separator"
      onDoubleClick={layout.reset}
      onKeyDownCapture={event => { if (["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) layout.beforeChange(); }}
      onPointerDownCapture={event => { if (event.button === 0) layout.start(event.pointerId); }} />}
    <ResizablePanel key="preview" id={previewId} className="split-pane" minSize={split ? `${MIN_PANE}px` : 0}>
      {preview}
    </ResizablePanel>
  </ResizablePanelGroup>;
}
