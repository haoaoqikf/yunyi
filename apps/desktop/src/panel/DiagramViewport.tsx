import { useEffect, useRef, useState, type ReactNode } from "react";

/** 保留图的字阶与键盘滚动，只在实际溢出时提示还有内容。 */
export function DiagramViewport({label, children, flow}: {
  label: string;
  children: ReactNode;
  flow?: {layout: string; streaming: boolean};
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const measure = () => setOverflow(el.scrollWidth - el.clientWidth > 2);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    measure();
    return () => observer.disconnect();
  }, []);
  return <>
    {overflow && <p className="diagram-scroll-hint" aria-hidden="true">↔ 左右滚动查看</p>}
    <div ref={viewport} className={flow ? "diagram-viewport flow-viewport" : "diagram-viewport"} tabIndex={0}
      aria-label={`${label}图形；图较大时可滚动查看`}
      data-flow-layout={flow?.layout} data-flow-stream={flow?.streaming ? "true" : undefined}>
      {children}
    </div>
  </>;
}
