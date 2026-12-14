import { useCallback, useLayoutEffect, useRef, type RefObject, type UIEvent } from "react";

type ReadingPosition = { block: Element; offset: number; line?: { range: Range; offset: number } };
type Viewport = { width: number; height: number; reading: ReadingPosition | null };

function readingPosition(thread: HTMLElement): ReadingPosition | null {
  const viewport = thread.getBoundingClientRect();
  const article = Array.from(thread.children).find(node => {
    if (!node.matches("article")) return false;
    const rect = node.getBoundingClientRect();
    return rect.bottom > viewport.top && rect.top < viewport.bottom;
  });
  if (!article) return null;
  const content = article.querySelector<HTMLElement>("[data-message-copy-body]");
  const blocks = content ? (content.classList.contains("markdown") ? content.children : [content]) : [];
  const block = Array.from(blocks).find(node => {
    const rect = node.getBoundingClientRect();
    return rect.bottom > viewport.top && rect.top < viewport.bottom;
  }) ?? article;
  const rect = block.getBoundingClientRect();
  const position: ReadingPosition = { block, offset: rect.top - viewport.top };
  // A paragraph can span the whole viewport. Keep a character on the current
  // line as well, so rewrapping it does not send the reader back to its start.
  const y = viewport.top + 3;
  if (block !== article && rect.top < y && rect.bottom > y) {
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
  const remember = useCallback((el: HTMLElement) => {
    previous.current = {
      width: window.innerWidth, height: window.innerHeight,
      reading: followTail.current ? null : readingPosition(el),
    };
  }, [followTail]);

  useLayoutEffect(() => {
    const el = thread.current;
    if (!visible || !el) return;
    remember(el);
    const resize = () => {
      const before = previous.current;
      if (!before || (before.width === window.innerWidth && before.height === window.innerHeight)) return;
      // Window resizing may clamp scrollTop before the scroll event. The
      // saved reading intent, rather than the new bottom distance, wins.
      if (followTail.current) el.scrollTop = el.scrollHeight;
      else if (before.reading && el.contains(before.reading.block)) {
        const { block, offset, line } = before.reading;
        const lineRect = line && block.contains(line.range.startContainer) ? line.range.getBoundingClientRect() : null;
        const delta = lineRect?.height && line
          ? lineRect.top - line.offset
          : block.getBoundingClientRect().top - offset;
        el.scrollTop += delta - el.getBoundingClientRect().top;
      }
      // If a much taller viewport clamps the old position, keep that original
      // anchor for a later restore-down until the reader actually scrolls.
      resizedTo.current = el.scrollTop;
      previous.current = { width: window.innerWidth, height: window.innerHeight, reading: before.reading };
    };
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      previous.current = null;
      resizedTo.current = null;
    };
  }, [followTail, remember, thread, visible]);

  return useCallback((event: UIEvent<HTMLElement>) => {
    if (!visible) return;
    const before = previous.current;
    if (before && (before.width !== window.innerWidth || before.height !== window.innerHeight)) return;
    const el = event.currentTarget;
    if (resizedTo.current !== null && Math.abs(el.scrollTop - resizedTo.current) < 1) return;
    resizedTo.current = null;
    followTail.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    remember(el);
  }, [followTail, remember, visible]);
}
