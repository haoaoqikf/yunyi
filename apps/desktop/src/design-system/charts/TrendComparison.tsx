import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { LineChart } from "@openuidev/react-ui/Charts/LineChart";
import "@openuidev/react-ui/styles/charts.css";

export type TrendSample = {year: number; primary: number; secondary: number};
type Props = {
  samples: readonly TrendSample[];
  half: number;
  unit: string;
  primary: string;
  secondary: string;
  title: string;
  preview?: boolean;
  palette?: string[];
  actions?: ReactNode;
  insight?: ReactNode;
  onPick?: (index: number, upper: boolean) => void;
};
const valueFormat = new Intl.NumberFormat("zh-CN", {maximumFractionDigits: 2, minimumFractionDigits: 2});
const show = (value: number) => valueFormat.format(value);
const shortViewport = () => window.matchMedia?.("(max-height: 820px)").matches ?? false;
function subscribeHeight(notify: () => void) {
  const media = window.matchMedia?.("(max-height: 820px)");
  media?.addEventListener("change", notify);
  return () => media?.removeEventListener("change", notify);
}

/** 展现相同起点的确定性双系列数据，不独立计算收益或调用模型。 */
export function TrendComparison({samples, half, unit, primary, secondary, title, preview = false, palette, actions, onPick, insight}: Props) {
  const [width, setWidth] = useState(0);
  const [reading, setReading] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const pickingY = useRef<number | null>(null);
  // Key names cannot collide even when a series is called “年份” or has the same label.
  const [category, primaryKey, secondaryKey] = ["年", `主 · ${primary}`, `次 · ${secondary}`];
  const rows = useMemo(() => samples.map(s => ({
    [category]: String(s.year), [primaryKey]: s.primary, [secondaryKey]: s.secondary,
  })), [category, primaryKey, secondaryKey, samples]);
  useEffect(() => {
    const host = plot.current;
    const svg = host?.querySelector("svg");
    if (!host || !svg) return;
    // The official chart measures its own left gutter. Reposition that gutter
    // as a whole: the chart still owns scales, paths, ticks and hit testing.
    const sync = () => {
      const hit = svg.querySelector<SVGRectElement>(":scope > g > rect");
      const size = Number(svg.getAttribute("width"));
      if (!hit || size <= 0) return;
      host.style.setProperty("--trend-gutter", `${Math.max(0, size - hit.width.baseVal.value)}px`);
      host.style.setProperty("--trend-area", `${hit.width.baseVal.value}px`);
      const ticks = [...svg.querySelectorAll(".openui-line-chart-x-tick, .openui-line-chart-x-tick-angled")];
      const limit = size <= 430 ? 3 : 5;
      const keep = new Set(Array.from({ length: limit }, (_, i) =>
        Math.round(i * (ticks.length - 1) / (limit - 1))));
      ticks.forEach((tick, i) => tick.toggleAttribute("data-yunyi-hidden-tick", ticks.length > limit && !keep.has(i)));
    };
    const resize = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    const layout = new MutationObserver(sync);
    resize.observe(host);
    layout.observe(svg, { attributes: true, subtree: true, attributeFilter: ["width"], childList: true });
    sync();
    return () => { resize.disconnect(); layout.disconnect(); };
  }, []);
  const last = samples.at(-1)!;
  const current = samples[reading ?? samples.length - 1] ?? last;
  const allGap = last.primary - last.secondary;
  const firstGap = samples[half].primary - samples[half].secondary;
  const laterGap = allGap - firstGap;
  const share = Math.round(laterGap / allGap * 100);
  const short = useSyncExternalStore(subscribeHeight, shortViewport);
  const h = preview ? (width >= 520 ? 265 : 206) : (short ? 159 : width >= 490 ? 193 : 165);
  function coordinate(index: number, series: number) {
    const dot = plot.current?.querySelectorAll(".openui-line-chart-lines > g")[series]
      ?.querySelectorAll<SVGCircleElement>("circle")[index];
    const matrix = dot?.getScreenCTM();
    return dot && matrix ?
      new DOMPoint(dot.cx.baseVal.value, dot.cy.baseVal.value).matrixTransform(matrix) : null;
  }
  return (
    <>
      {!preview && <div className="trend-result">
        <h2>{last.year} 年后，相差 <strong>{show(allGap)}</strong> {unit}</h2>
        <p>同样起点：{primary} <b>{show(last.primary)} {unit}</b>，{secondary} <b>{show(last.secondary)} {unit}</b>。</p>
      </div>}
      <div className={preview ? "trend-chart trend-chart-preview" : "trend-chart"}>
        <header className="trend-chart-header">
          <div><h3>{preview ? "资产增长明细" : title}</h3><p>期末资产 · {unit}</p></div>
          {actions}
        </header>
        {insight}
        {preview && <div className="trend-preview-metrics">
          <div><span>期末差额</span><strong>{show(allGap)} <small>{unit}</small></strong></div>
          <div><span>{primary}</span><strong>{show(last.primary)} <small>{unit}</small></strong></div>
          <div><span>{secondary}</span><strong>{show(last.secondary)} <small>{unit}</small></strong></div>
        </div>}
      <div className="trend-reader" ref={plot}
        onPointerLeave={() => { setReading(null); pickingY.current = null; }}
        onBlur={() => setReading(null)}
        onKeyDown={(e) => {
          const i = reading ?? samples.length - 1;
          if (e.key === "Escape") { setReading(null); return; }
          if (e.key === "Enter" && onPick) { e.preventDefault(); onPick(i, true); return; }
          const next = ["ArrowLeft", "ArrowDown"].includes(e.key) ? Math.max(0, i - 1)
            : ["ArrowRight", "ArrowUp"].includes(e.key) ? Math.min(samples.length - 1, i + 1)
            : e.key === "Home" ? 0 : e.key === "End" ? samples.length - 1 : null;
          if (next !== null) { e.preventDefault(); setReading(next); }
        }}
        tabIndex={0} role="slider" aria-label="查看年份数据"
        aria-valuemin={0} aria-valuemax={last.year} aria-valuenow={current.year}
        aria-valuetext={`${title}，第 ${current.year} 年，${primary} ${show(current.primary)} ${unit}，${secondary} ${show(current.secondary)} ${unit}`}>
        <div aria-hidden="true"
          onPointerDownCapture={(e) => { pickingY.current = e.clientY; }}
          onPointerMove={(e) => {
            if (e.pointerType === "touch") return;
            const hits = plot.current?.querySelectorAll<SVGCircleElement>(".openui-line-chart-lines > g:first-child circle");
            if (!hits?.length) return;
            let low = 0, high = hits.length - 1;
            while (low < high) {
              const mid = Math.floor((low + high) / 2);
              const left = coordinate(mid, 0), right = coordinate(mid + 1, 0);
              if (!left || !right) return;
              if (e.clientX > (left.x + right.x) / 2) low = mid + 1; else high = mid;
            }
            setReading(low);
          }}>
          <LineChart data={rows} categoryKey={category} variant="linear" condensed legend={false}
            height={h} yTickCount={3} showDots crosshair
            customPalette={palette ?? ["var(--data-primary)", "var(--data-comparison)"]}
            onClick={(_, index) => {
              const high = coordinate(index, 0), low = coordinate(index, 1), y = pickingY.current;
              setReading(index);
              const upper = y === null || !high || !low || Math.abs(y - high.y) <= Math.abs(y - low.y);
              onPick?.(index, upper);
            }} />
        </div>
        <span className="trend-axis-year" aria-hidden="true">年</span>
      </div>
        <dl className="trend-values" aria-label={reading === null ? "期末数据" : `第 ${current.year} 年数据`}>
          <div><dt><i aria-hidden="true" style={palette?.[0] ? {backgroundColor:palette[0]} : undefined} />{primary}</dt><dd>{show(current.primary)}<small>{unit}</small></dd></div>
          <div><dt><i aria-hidden="true" style={palette?.[1] ? {backgroundColor:palette[1]} : undefined} />{secondary}</dt><dd>{show(current.secondary)}<small>{unit}</small></dd></div>
        </dl>
      </div>
      <aside className="trend-insight" aria-label="核心洞察">
        <strong>约 {share}% 的差额来自后 {last.year - samples[half].year} 年</strong>
        <span>前 {samples[half].year} 年增加 {show(firstGap)} {unit}，后 {last.year - samples[half].year} 年增加 {show(laterGap)} {unit}。</span>
      </aside>
    </>
  );
}
