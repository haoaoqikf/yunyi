import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** 依据实际图宽响应侧栏和窗口变化，不用全局断点猜图宽。 */
export function useDiagramWidth() {
  const figureRef = useRef<HTMLElement>(null);
  const [available, setAvailable] = useState(0);
  useLayoutEffect(() => {
    const figure = figureRef.current;
    if (!figure) return;
    const measure = () => setAvailable(figure.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(figure);
    measure();
    return () => observer.disconnect();
  }, []);
  return {figureRef, available};
}

/** 保留图的字阶与键盘滚动，只在实际溢出时提示还有内容。 */
export function DiagramViewport({label, children, flow}: {
  label: string;
  children: ReactNode;
  flow?: {layout: string; streaming: boolean};
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState({x:false,y:false});
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const measure = () => {
      const x=el.scrollWidth - el.clientWidth > 2;
      const y=Boolean(flow) && el.scrollHeight - el.clientHeight > 2;
      setOverflow(previous=>previous.x === x && previous.y === y ? previous : {x,y});
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    measure();
    return () => observer.disconnect();
  }, [Boolean(flow)]);
  const direction=overflow.x ? overflow.y ? "横向或纵向" : "左右" : overflow.y ? "上下" : "";
  return <>
    {direction && <p className="diagram-scroll-hint" aria-hidden="true">{overflow.x ? "↔" : "↕"} {direction}滚动查看</p>}
    <div ref={viewport} className={flow ? "diagram-viewport flow-viewport" : "diagram-viewport"} tabIndex={direction ? 0 : undefined}
      role={direction ? "region" : undefined}
      aria-label={direction ? `${label}图形；可${direction}滚动查看` : undefined}
      data-flow-layout={flow?.layout} data-flow-stream={flow?.streaming ? "true" : undefined}>
      {children}
    </div>
  </>;
}

/** 静态材质只改变填充；各图保留原有的尺寸、端口和箭头布局。 */
export function DiagramMaterials({id}: {id: string}) {
  return <>
    <linearGradient id={id + "-node"} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor="color-mix(in srgb, var(--yy-figure-node, var(--figure-surface)) 78%, var(--surface-edge))" />
      <stop offset="70%" stopColor="var(--yy-figure-node, var(--figure-surface))" />
      <stop offset="100%" stopColor="color-mix(in srgb, var(--yy-figure-node, var(--figure-surface)) 82%, var(--yy-figure-group, var(--fill)))" />
    </linearGradient>
    <linearGradient id={id + "-group"} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor="var(--yy-figure-group, var(--fill))" />
      <stop offset="100%" stopColor="color-mix(in srgb, var(--yy-figure-group, var(--fill)) 53%, var(--figure-surface))" />
    </linearGradient>
  </>;
}
