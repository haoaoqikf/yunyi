import { useLayoutEffect, type RefObject } from "react";

const clearance = "--entry-clearance";

/** Measure the interaction layer only when its size changes, never on scroll. */
export function useFloatingEntry(
  enabled: boolean, thread: RefObject<HTMLElement | null>,
  entry: RefObject<HTMLDivElement | null>, followTail: RefObject<boolean>,
) {
  useLayoutEffect(() => {
    const scroller = thread.current;
    const dock = entry.current;
    if (!enabled || !scroller || !dock) return;
    let size = -1;
    let revealFrame = 0;

    const revealFocused = () => {
      const field = document.activeElement;
      if (!(field instanceof HTMLElement) || field === scroller || !scroller.contains(field)) return;
      const rect = field.getBoundingClientRect();
      const cover = dock.getBoundingClientRect();
      const limit = cover.top - 8;
      if (rect.height && rect.bottom > limit && rect.left < cover.right && rect.right > cover.left) {
        scroller.scrollTop += Math.ceil(rect.bottom - limit);
      }
    };
    const queueReveal = () => {
      cancelAnimationFrame(revealFrame);
      // Run after the browser has performed its own focus-triggered scroll.
      revealFrame = requestAnimationFrame(revealFocused);
    };
    const measure = () => {
      const next = Math.ceil(dock.getBoundingClientRect().height);
      if (next === size) return;
      size = next;
      scroller.style.setProperty(clearance, next + "px");
      if (followTail.current) scroller.scrollTop = scroller.scrollHeight;
      queueReveal();
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(dock, {box:"border-box"});
    scroller.addEventListener("focusin", queueReveal);
    return () => {
      observer?.disconnect();
      scroller.removeEventListener("focusin", queueReveal);
      cancelAnimationFrame(revealFrame);
      scroller.style.removeProperty(clearance);
    };
  }, [enabled, thread, entry, followTail]);
}
