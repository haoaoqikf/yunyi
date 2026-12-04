import { useEffect, useId, useRef, useState } from "react";

export type TrendSample = {year: number; primary: number; secondary: number};
type Props = {
  samples: readonly TrendSample[];
  half: number;
  unit: string;
  primary: string;
  secondary: string;
  title: string;
  onPick?: (index: number, upper: boolean) => void;
};
const valueFormat = new Intl.NumberFormat("zh-CN", {maximumFractionDigits: 1, minimumFractionDigits: 1});
const tickFormat = new Intl.NumberFormat("zh-CN", {maximumSignificantDigits: 4});
const show = (value: number) => valueFormat.format(value);

function stepFor(value: number) {
  const exponent = 10 ** Math.floor(Math.log10(value / 4));
  const scaled = value / (4 * exponent);
  return ([1, 2, 2.5, 5, 10].find(n => n >= scaled) ?? 10) * exponent;
}

/** 展现相同起点的确定性双系列数据，不独立计算收益或调用模型。 */
export function TrendComparison({samples, half, unit, primary, secondary, title, onPick}: Props) {
  const [width, setWidth] = useState(960);
  const [reading, setReading] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const fillId = useId();
  useEffect(() => {
    if (!plot.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, entry.contentRect.width)));
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);
  const last = samples.at(-1)!;
  const current = samples[reading ?? samples.length - 1] ?? last;
  const allGap = last.primary - last.secondary;
  const firstGap = samples[half].primary - samples[half].secondary;
  const laterGap = allGap - firstGap;
  const share = Math.round(laterGap / allGap * 100);
  const h = width >= 700 ? 320 : width >= 475 ? 262 : 214;
  const left = 3, endX = Math.max(4, width - (width > 480 ? 56 : 42));
  const startY = 28, endY = h - 34;
  const step = stepFor(Math.max(...samples.map(s => Math.max(s.primary, s.secondary))));
  const steps = Math.ceil(Math.max(...samples.map(s => Math.max(s.primary, s.secondary))) / step);
  const x = (year: number) => left + year / last.year * (endX - left);
  const y = (n: number) => endY - n / (steps * step) * (endY - startY);
  const path = (points: readonly TrendSample[], key: "primary" | "secondary") =>
    points.map(p => `${x(p.year).toFixed(2)},${y(p[key]).toFixed(2)}`).join(" ");
  const hi = path(samples, "primary"), lo = path(samples, "secondary");
  const allTicks = Array.from({length: 5}, (_, i) => Math.round(last.year * i / 4));
  const ticks = [...new Set(width < 380 ? [allTicks[0], allTicks[2], allTicks[4]] : allTicks)];
  const pick = (clientX: number) => {
    const rect = plot.current?.getBoundingClientRect();
    if (!rect) return samples.length - 1;
    const year = (clientX - rect.left - left) / (endX - left) * last.year;
    return samples.reduce((best, next, i) => Math.abs(next.year - year) < Math.abs(samples[best].year - year) ? i : best, 0);
  };
  return (
    <>
      <div className="trend-summary">
        <div className="trend-result">
          <span>{last.year} 年后的差额</span>
          <strong>{show(allGap)}<small>{unit}</small></strong>
        </div>
        <dl className="trend-values" aria-label={reading === null ? "期末数据" : `第 ${current.year} 年数据`}>
          <div><dt><i aria-hidden="true" />{primary}</dt><dd>{show(current.primary)}<small>{unit}</small></dd></div>
          <div><dt><i aria-hidden="true" />{secondary}</dt><dd>{show(current.secondary)}<small>{unit}</small></dd></div>
        </dl>
      </div>
      <div className="trend-reader" ref={plot}>
        <svg viewBox={`0 0 ${width} ${h}`} role="img" aria-label={`${title}（折线图）`}>
          <defs>
            <linearGradient id={fillId} x2="0%" y2="100%">
              <stop offset="0" stopColor="var(--data-primary)" stopOpacity=".12" />
              <stop offset="1" stopColor="var(--data-primary)" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <text x={width - 1} y={11} textAnchor="end">{unit}</text>
          {Array.from({length: steps + 1}, (_, i) => (
            <g key={i}>
              <line className="trend-grid" x1={left} x2={endX} y1={y(i * step)} y2={y(i * step)} />
              <text x={width - 1} y={y(i * step) + 4} textAnchor="end">{tickFormat.format(i * step)}</text>
            </g>
          ))}
          {ticks.map((t, i) => <text key={t} x={x(t)} y={h - 9} textAnchor={i === 0 ? "start" : t === last.year ? "end" : "middle"}>{t}{t === last.year ? " 年" : ""}</text>)}
          <g className="trend-traces">
            <polygon points={`${hi} ${path([...samples].reverse(), "secondary")}`} fill={`url(#${fillId})`} />
            <polyline className="trend-line-secondary" points={lo} />
            <polyline className="trend-line-primary" points={hi} />
          </g>
          {reading !== null && (
            <g>
              <line className="trend-guide" x1={x(current.year)} x2={x(current.year)} y1={startY} y2={endY} />
              <circle className="trend-dot-secondary" cx={x(current.year)} cy={y(current.secondary)} r={3} />
              <circle className="trend-dot-primary" cx={x(current.year)} cy={y(current.primary)} r={3} />
              <text className="trend-cursor-label" x={Math.min(endX - 26, Math.max(28, x(current.year)))} y={15} textAnchor="middle">第 {current.year} 年</text>
            </g>
          )}
        </svg>
        <div
          className="trend-focus"
          tabIndex={0}
          role="slider"
          aria-label="查看年份数据"
          aria-valuemin={0}
          aria-valuemax={last.year}
          aria-valuenow={current.year}
          aria-valuetext={`第 ${current.year} 年，${primary} ${show(current.primary)} ${unit}，${secondary} ${show(current.secondary)} ${unit}`}
          onPointerMove={(e) => { if (e.pointerType !== "touch") setReading(pick(e.clientX)); }}
          onPointerLeave={() => setReading(null)}
          onClick={(e) => {
            const i = pick(e.clientX);
            const targetY = e.clientY - e.currentTarget.getBoundingClientRect().top;
            const upper = Math.abs(y(samples[i].primary) - targetY) <= Math.abs(y(samples[i].secondary) - targetY);
            setReading(i);
            onPick?.(i, upper);
          }}
          onBlur={() => setReading(null)}
          onKeyDown={(e) => {
            const i = reading ?? samples.length - 1;
            if (e.key === "Escape") { setReading(null); return; }
            if (e.key === "Enter" && onPick) { e.preventDefault(); onPick(i, true); return; }
            const key = ["ArrowLeft", "ArrowDown"].includes(e.key) ? Math.max(0, i - 1) : ["ArrowRight", "ArrowUp"].includes(e.key) ?
              Math.min(samples.length - 1, i + 1) : e.key === "Home" ? 0 : e.key === "End" ? samples.length - 1 : null;
            if (key !== null) { e.preventDefault(); setReading(key); }
          }}
        />
      </div>
      <aside className="trend-insight" aria-label="核心洞察">
        <div>
          <span className="trend-insight-label">核心洞察</span>
          <strong>{share}%</strong>
          <span>的最终差额在后 {last.year - samples[half].year} 年累积</span>
        </div>
        <div className="trend-contributions">
          <div className="trend-segments" aria-hidden="true" style={{gridTemplateColumns: `${firstGap}fr ${laterGap}fr`}}><i /><i /></div>
          <div><span>前 {samples[half].year} 年 <b>{show(firstGap)} {unit}</b></span><span>后 {last.year - samples[half].year} 年 <b>{show(laterGap)} {unit}</b></span></div>
        </div>
      </aside>
    </>
  );
}
