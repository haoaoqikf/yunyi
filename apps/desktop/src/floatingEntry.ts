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
    let budget = -1;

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
      const usable = Math.max(0, scroller.clientHeight - next);
      if (budget !== usable) {
        budget = usable;
        scroller.style.setProperty("--focus-viewport-height", usable + "px");
        scroller.style.setProperty("--focus-main-plot", Math.min(356, Math.max(208, usable - 308)) + "px");
        scroller.dataset.focusBudget = usable >= 690 ? "roomy" : "compact";
      }
      if (next === size) return;
      size = next;
      scroller.style.setProperty(clearance, next + "px");
      if (followTail.current) scroller.scrollTop = scroller.scrollHeight;
      queueReveal();
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(dock, {box:"border-box"});
    observer?.observe(scroller, {box:"border-box"});
    scroller.addEventListener("focusin", queueReveal);
    return () => {
      observer?.disconnect();
      scroller.removeEventListener("focusin", queueReveal);
      cancelAnimationFrame(revealFrame);
      scroller.style.removeProperty(clearance);
      scroller.style.removeProperty("--focus-viewport-height");
      scroller.style.removeProperty("--focus-main-plot");
      delete scroller.dataset.focusBudget;
    };
  }, [enabled, thread, entry, followTail]);
}
