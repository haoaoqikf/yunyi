import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent, RefObject } from "react";

const DEFAULT_SPLIT = .44;
const INSPECTION_SPLIT = .64;
const STORAGE_KEY = "yunyi.preview-split";
const INSPECTION_STORAGE_KEY = "yunyi.inspection-split";
const MIN_CHAT = 360;
const MIN_PREVIEW = 360;
const DIVIDER = 10;
const NARROW = 760;

function preference(key: string, fallback: number) {
  try {
    const stored = localStorage.getItem(key);
    const value = Number(stored);
    if (stored !== null && value > 0 && value < 1) return value;
  } catch {
    // 预览比例不是必须配置；本地存储不可用时仍可调整本次布局。
  }
  return fallback;
}

function remember(key: string, value: number) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // 关闭浏览器存储不会影响预览功能。
  }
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
  const measured = useRef(width);
  const drag = useRef<{ id: number; offset: number; last: number; key: string } | null>(null);

  const narrow = width <= NARROW;
  const layout: "closed" | "focus" | "split" = !open ? "closed" : narrow || focused ? "focus" : "split";
  const usable = Math.max(width - railWidth - DIVIDER, MIN_CHAT + MIN_PREVIEW);
  const minimum = MIN_CHAT / usable;
  const maximum = 1 - MIN_PREVIEW / usable;
  const clamp = (value: number) => Math.max(minimum, Math.min(maximum, value));
  const ratio = clamp(preferred[key]);
  const style = layout === "split" ? {
    "--chat-pane": `${ratio}fr`,
    "--preview-pane": `${1 - ratio}fr`,
    "--preview-divider": `${DIVIDER}px`,
  } as CSSProperties : undefined;

  useLayoutEffect(() => {
    const host = root.current;
    if (!host) return;
    function measure() {
      const next = host!.getBoundingClientRect().width || window.innerWidth;
      const rail = host!.querySelector(":scope > .workspace-progress");
      setRailWidth(rail?.getBoundingClientRect().width ?? 0);
      if (next === measured.current) return;
      if (open && layout === "split") beforeChange();
      measured.current = next;
      setWidth(next);
    }
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(host);
    const childObserver = new MutationObserver(measure);
    childObserver.observe(host, { childList: true });
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      childObserver.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [beforeChange, layout, open, root]);

  useLayoutEffect(() => {
    if (layout === "split" && (!drag.current || drag.current.key === key)) return;
    if (drag.current) {
      remember(drag.current.key, drag.current.last);
      drag.current = null;
      setDragging(false);
    }
  }, [layout, key]);

  const show = useCallback((initialFocus = false) => {
    beforeChange();
    setFocused(initialFocus);
  }, [beforeChange]);
  const toggle = useCallback(() => {
    beforeChange();
    setFocused((value) => !value);
  }, [beforeChange]);

  function setSplit(value: number) {
    beforeChange();
    setPreferred(previous => ({ ...previous, [key]: value }));
    remember(key, value);
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? .1 : .02;
    const next = event.key === "ArrowLeft" ? clamp(ratio - step)
      : event.key === "ArrowRight" ? clamp(ratio + step)
      : event.key === "Home" ? minimum
      : event.key === "End" ? maximum
      : null;
    if (next === null) return;
    event.preventDefault();
    setSplit(next);
  }
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return;
    const el = event.currentTarget;
    const box = el.getBoundingClientRect();
    event.preventDefault();
    el.focus({ preventScroll: true });
    el.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, offset: event.clientX - (box.left + box.width / 2), last: ratio, key };
    setDragging(true);
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    const host = root.current;
    if (!active || active.id !== event.pointerId || !host) return;
    const position = event.clientX - host.getBoundingClientRect().left - railWidth - active.offset - DIVIDER / 2;
    const next = clamp(position / usable);
    if (next === active.last) return;
    beforeChange();
    active.last = next;
    setPreferred(previous => ({ ...previous, [active.key]: next }));
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    remember(active.key, active.last);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  return {
    layout,
    narrow,
    dragging,
    style,
    splitRatio: layout === "split" ? ratio : null,
    show,
    toggle,
    separator: layout === "split" && (
      <div
        className="preview-separator"
        role="separator"
        aria-label="调整对话与预览宽度"
        aria-orientation="vertical"
        aria-controls="chat-pane"
        aria-valuemin={Math.floor(minimum * 100)}
        aria-valuemax={Math.ceil(maximum * 100)}
        aria-valuenow={Math.round(ratio * 100)}
        aria-valuetext={`对话 ${Math.round(ratio * 100)}%，预览 ${100 - Math.round(ratio * 100)}%`}
        tabIndex={0}
        onDoubleClick={() => setSplit(defaultRatio)}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
      />
    ),
  };
}
