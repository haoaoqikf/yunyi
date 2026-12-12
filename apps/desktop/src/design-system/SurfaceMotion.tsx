import { createContext, useContext, useEffect, useState, type ReactNode, type HTMLAttributes } from "react";
import { AnimatePresence, LazyMotion, LayoutGroup, MotionConfig, domAnimation, m } from "motion/react";

const Timing = createContext({ feedback: 0, view: 0 });
const ease = [0.2, 0.8, 0.2, 1] as const;
const loadLayout = () => import("./motionFeatures").then(module => module.default);

export function LayoutMotion({id, children}: {id: string; children: ReactNode}) {
  return <LazyMotion features={loadLayout} strict><LayoutGroup id={id}>{children}</LayoutGroup></LazyMotion>;
}

function seconds(name: string, style: CSSStyleDeclaration) {
  const raw = style.getPropertyValue(name).trim();
  const value = Number.parseFloat(raw) / (raw.endsWith("ms") ? 1000 : 1);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function useSurfaceTiming() { return useContext(Timing); }

export function SurfaceMotion({children}: {children: ReactNode}) {
  const [timing, setTiming] = useState({feedback: 0, view: 0});
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const style = getComputedStyle(document.documentElement);
    const feedback = seconds("--motion-feedback", style);
    const view = seconds("--motion-state", style);
    const update = () => setTiming(query?.matches ? {feedback: 0, view: 0} : {feedback, view});
    update();
    query?.addEventListener?.("change", update);
    return () => query?.removeEventListener?.("change", update);
  }, []);
  return <LazyMotion features={domAnimation} strict>
    <MotionConfig reducedMotion="user"><Timing.Provider value={timing}>{children}</Timing.Provider></MotionConfig>
  </LazyMotion>;
}

/** Do not animate reflow, a native WebView, or the lifetime of the document. */
export function SurfaceEntrance({animateIn, children}: {animateIn: boolean; children: ReactNode}) {
  const { view } = useSurfaceTiming();
  return <m.header initial={view && animateIn ? {opacity: 0.78, x: 8} : false}
    animate={{opacity: 1, x: 0}} transition={{duration: view, ease}}>{children}</m.header>;
}

/** A position-only projection keeps glyphs/text crisp at both sizes. */
export function PreviewTitle({id, full, children}: {id: number; full: boolean; children: ReactNode}) {
  const { view } = useSurfaceTiming();
  return <LayoutMotion id={`preview-${id}`}>
    <m.div key={full ? "full" : "split"} layout={view ? "position" : false}
      layoutId={view ? "title" : undefined} transition={{duration: view, ease}}
      className="resource-title" data-preview-title-mode={full ? "full" : "split"}>{children}</m.div>
  </LayoutMotion>;
}

export type MotionTraceRect = {top: number; left: number; width: number; height: number};

export function ClosingChrome({rect, edge, onDone}: {rect: MotionTraceRect; edge: "left" | "right"; onDone: () => void}) {
  const { feedback } = useSurfaceTiming();
  useEffect(() => { if (!feedback) onDone(); }, [feedback, onDone]);
  if (!feedback) return null;
  return <m.div className="surface-closing-chrome" data-edge={edge} aria-hidden="true" inert
    style={rect} initial={{opacity: 0.56, x: 0}} animate={{opacity: 0, x: edge === "right" ? 9 : -9}}
    transition={{duration: feedback, ease}} onAnimationComplete={onDone} />;
}

export function MotionChevron({expanded, children}: {expanded: boolean; children: ReactNode}) {
  const { feedback: duration } = useSurfaceTiming();
  return <m.span initial={false} animate={{rotate: expanded ? 90 : 0}}
    transition={{duration, ease: [0.2, 0.8, 0.2, 1]}}
    className="inline-flex shrink-0" data-motion={duration ? "rotate" : "static"} aria-hidden="true">{children}</m.span>;
}

export function ProgressPulse() {
  const { feedback: duration } = useSurfaceTiming();
  return <m.span className="inline-block size-[6px] shrink-0 rounded-full bg-current"
    aria-hidden="true" data-motion={duration ? "pulse" : "static"} animate={duration ? {opacity: [0.55, 1]} : {opacity: 1}}
    transition={{duration: duration ? 0.85 : 0, repeat: duration ? 1 : 0, repeatType: "mirror", ease: "easeInOut"}} />;
}


export function EnteringRail({children, ...props}: Pick<HTMLAttributes<HTMLElement>, "children" | "className" | "aria-label" | "aria-labelledby">) {
  const { feedback: duration } = useSurfaceTiming();
  return <m.aside {...props} initial={duration ? {opacity: 0.72} : false}
    animate={{opacity: 1}} transition={{duration}}>{children}</m.aside>;
}


export function WorkspaceReveal({visible = true, animateIn = true, children}: {
  visible?: boolean; animateIn?: boolean; children: ReactNode;
}) {
  const { view } = useSurfaceTiming();
  return <m.div className="workspace-reveal" hidden={!visible} data-workspace-reveal
    initial={animateIn && visible && view ? {opacity: 0.82} : false}
    animate={{opacity: 1}} transition={{duration: view, ease}}>
    {children}
  </m.div>;
}

export function RailGroup({children}: {children: ReactNode}) {
  return <LayoutMotion id="discovery-items">
    <AnimatePresence initial={false} mode="popLayout">{children}</AnimatePresence>
  </LayoutMotion>;
}

export function RailItems({children}: {children: ReactNode}) {
  return <ul><AnimatePresence initial={false} mode="popLayout">{children}</AnimatePresence></ul>;
}

export function railRowMotion(duration: number) {
  return {
    layout: duration > 0 ? "position" as const : false,
    initial: false as const,
    animate: {opacity: 1},
    exit: {opacity: duration ? 0 : 1, pointerEvents: "none" as const},
    transition: {duration, ease},
  };
}


export function FeedbackLabel({value}: {value: string}) {
  const { feedback } = useSurfaceTiming();
  return <m.span key={value} data-motion-feedback={feedback ? "fade" : "static"}
    initial={feedback ? {opacity: 0.65} : false}
    animate={{opacity: 1}} transition={{duration: feedback, ease}}>{value}</m.span>;
}
