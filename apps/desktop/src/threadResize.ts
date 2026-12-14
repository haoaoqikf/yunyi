import { useCallback, useLayoutEffect, useRef, type RefObject, type UIEvent } from "react";

type ReadingPosition = { block: Element; offset: number; line?: { range: Range; offset: number } };
type Viewport = { width: number; height: number; top: number; reading: ReadingPosition | null };

// The timeline's direct children and Markdown blocks are in vertical flow.
// Skip the offscreen prefix without copying or measuring the entire list.
function firstVisible(nodes: ArrayLike<Element>, { top, bottom }: DOMRect, selector?: string) {
  let low = 0, high = nodes.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (nodes[middle].getBoundingClientRect().bottom <= top) low = middle + 1;
    else high = middle;
  }
  for (; low < nodes.length; low++) {
    const node = nodes[low], bounds = node.getBoundingClientRect();
    if (bounds.top >= bottom) break;
    if (bounds.bottom > top && (!selector || node.matches(selector))) return node;
  }
  return null;
}

function readingPosition(thread: HTMLElement, precise: boolean): ReadingPosition | null {
  const viewport = thread.getBoundingClientRect();
  const article = firstVisible(thread.children, viewport, "article");
  if (!article) return null;
  const content = article.querySelector<HTMLElement>("[data-message-copy-body]");
  const blocks = content ? (content.classList.contains("markdown") ? content.children : [content]) : [];
  const block = firstVisible(blocks, viewport) ?? article;
  const rect = block.getBoundingClientRect();
  const position: ReadingPosition = { block, offset: rect.top - viewport.top };
  // A paragraph can span the whole viewport. Keep a character on the current
  // line as well, so rewrapping it does not send the reader back to its start.
  const y = viewport.top + 3;
  if (precise && block !== article && rect.top < y && rect.bottom > y) {
    const range = document.caretRangeFromPoint?.(
      Math.max(viewport.left, rect.left) + Math.min(12, rect.width / 2), y,
    );
    if (range && block.contains(range.startContainer)) {
      const line = range.getBoundingClientRect();
      if (line.height > 0 && line.top <= y && line.bottom >= y)
        position.line = { range, offset: line.top - viewport.top };
    }
  }
  return position;
}

export function useThreadResize(
  thread: RefObject<HTMLElement | null>, followTail: RefObject<boolean>, visible: boolean,
) {
  const previous = useRef<Viewport | null>(null);
  const resizedTo = useRef<number | null>(null);
  const scrollTop = useRef(0);
  const queueCapture = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const el = thread.current;
    if (!visible || !el) return;
    let frame = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const capture = (precise: boolean) => {
      if (el.closest("[hidden]")) return;
      scrollTop.current = el.scrollTop;
      previous.current = {
        width: window.innerWidth, height: window.innerHeight, top: scrollTop.current,
        reading: followTail.current ? null : readingPosition(el, precise),
      };
    };
    const cancelCapture = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      clearTimeout(settle);
    };
    capture(true);
    queueCapture.current = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        const before = previous.current;
        if (before?.width === window.innerWidth && before.height === window.innerHeight) capture(false);
      });
      clearTimeout(settle);
      if (!followTail.current) settle = setTimeout(() => {
        const before = previous.current;
        if (before?.width === window.innerWidth && before.height === window.innerHeight) capture(true);
      }, 120);
    };
    const resize = () => {
      const before = previous.current;
      if (!before || (before.width === window.innerWidth && before.height === window.innerHeight)) return;
      cancelCapture();
      // Resize can clamp scrollTop before its scroll event. The reader's last
      // intent wins; do not replay a stale anchor if a scroll beat the frame.
      const top = scrollTop.current;
      const reading = before.top === top && before.reading && el.contains(before.reading.block)
        ? before.reading : null;
      if (followTail.current) el.scrollTop = el.scrollHeight;
      else if (reading) {
        const { block, offset, line } = reading;
        const lineRect = line && block.contains(line.range.startContainer) ? line.range.getBoundingClientRect() : null;
        const delta = lineRect?.height && line
          ? lineRect.top - line.offset
          : block.getBoundingClientRect().top - offset;
        el.scrollTop += delta - el.getBoundingClientRect().top;
      } else el.scrollTop = top;
      // A clamped temporary viewport must not overwrite the original position
      // before restore-down unless the reader actually scrolls again.
      resizedTo.current = el.scrollTop;
      previous.current = { width: window.innerWidth, height: window.innerHeight, top, reading };
    };
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      cancelCapture();
      queueCapture.current = null;
      previous.current = null;
      resizedTo.current = null;
    };
  }, [followTail, thread, visible]);

  return useCallback((event: UIEvent<HTMLElement>) => {
    if (!visible) return;
    const before = previous.current;
    if (before && (before.width !== window.innerWidth || before.height !== window.innerHeight)) return;
    const el = event.currentTarget;
    const top = el.scrollTop;
    if (resizedTo.current !== null && Math.abs(top - resizedTo.current) < 1) return;
    resizedTo.current = null;
    scrollTop.current = top;
    followTail.current = el.scrollHeight - top - el.clientHeight < 60;
    queueCapture.current?.();
  }, [followTail, visible]);
}
