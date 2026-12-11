import { createContext, useContext, useEffect, useState, type ReactNode, type HTMLAttributes } from "react";
import { LazyMotion, MotionConfig, domAnimation, m } from "motion/react";

const Timing = createContext(0);

export function SurfaceMotion({children}: {children: ReactNode}) {
  const [duration, setDuration] = useState(0);
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const token = getComputedStyle(document.documentElement).getPropertyValue("--motion-feedback").trim();
    const seconds = parseFloat(token) / (token.endsWith("ms") ? 1000 : 1);
    const update = () => setDuration(query?.matches || !Number.isFinite(seconds) ? 0 : seconds);
    update();
    query?.addEventListener?.("change", update);
    return () => query?.removeEventListener?.("change", update);
  }, []);
  return <LazyMotion features={domAnimation} strict>
    <MotionConfig reducedMotion="user"><Timing.Provider value={duration}>{children}</Timing.Provider></MotionConfig>
  </LazyMotion>;
}

/** Do not animate reflow, a native WebView, or the lifetime of the document. */
export function SurfaceEntrance({active, children}: {active: boolean; children: ReactNode}) {
  const duration = useContext(Timing);
  return <m.header initial={duration ? {opacity: 0.72, y: 3} : false}
    animate={{opacity: active ? 1 : duration ? 0.72 : 1, y: active || !duration ? 0 : 3}}
    transition={{duration}}>{children}</m.header>;
}

export function MotionChevron({expanded, children}: {expanded: boolean; children: ReactNode}) {
  const duration = useContext(Timing);
  return <m.span initial={false} animate={{rotate: expanded ? 90 : 0}}
    transition={{duration, ease: [0.2, 0.8, 0.2, 1]}}
    className="inline-flex shrink-0" data-motion={duration ? "rotate" : "static"} aria-hidden="true">{children}</m.span>;
}

export function ProgressPulse() {
  const duration = useContext(Timing);
  return <m.span className="inline-block size-[6px] shrink-0 rounded-full bg-current"
    aria-hidden="true" data-motion={duration ? "pulse" : "static"} animate={duration ? {opacity: [0.55, 1]} : {opacity: 1}}
    transition={{duration: duration ? 1.5 : 0, repeat: duration ? 4 : 0, repeatType: "reverse", ease: "easeInOut"}} />;
}


export function EnteringRail({children, ...props}: Pick<HTMLAttributes<HTMLElement>, "children" | "className" | "aria-label" | "aria-labelledby">) {
  const duration = useContext(Timing);
  return <m.aside {...props} initial={duration ? {opacity: 0.72} : false}
    animate={{opacity: 1}} transition={{duration}}>{children}</m.aside>;
}
