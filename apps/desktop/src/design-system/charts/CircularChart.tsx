import { PieChart } from "@openuidev/react-ui/Charts/PieChart";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../components/Button";

// Both renderers size the outer circle against the same plot slot.
export const circularDiameter = .82;

type Slice = { label: string; value: number; color: string; index: number };
type Slices = { slices: Slice[]; hidden: ReadonlySet<string>; label: string };

const portion = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });

export function CircularLegend({ slices, hidden, label, onToggle, unit }: Slices & { onToggle: (name: string) => void; unit?: string }) {
  const scale = Math.max(0, ...slices.filter(slice => !hidden.has(slice.label)).map(slice => slice.value));
  const visibleTotal = scale ? slices.reduce((total, slice) => hidden.has(slice.label) ? total : total + slice.value / scale, 0) : 0;
  return <div className="circular-legend circular-details" role="group" aria-label={label}>
    {slices.map(({ label: name, color, value }) => {
      const shown = !hidden.has(name);
      const share = shown && visibleTotal > 0 ? portion.format(value / scale / visibleTotal) : undefined;
      return <Button key={name} variant="quiet" aria-pressed={shown} aria-label={name}
        aria-description={[`${value}${unit ? " " + unit : ""}`, share ? `占当前显示数据 ${share}` : ""].filter(Boolean).join("，") || undefined} onClick={() => onToggle(name)}>
        <i aria-hidden="true" style={{ backgroundColor: color }} />
        <span className="circular-category">{name}</span>
        <span className="circular-amount" aria-hidden="true">{value}{unit ? ` ${unit}` : ""}</span>
        {share && <span className="circular-share" aria-hidden="true">{share}</span>}
      </Button>;
    })}
  </div>;
}

export function CircularComposition({children, legend}: {children:ReactNode; legend:ReactNode}) {
  return <div className="circular-composition" data-with-details={Boolean(legend) || undefined}>
    {children}
    {legend}
  </div>;
}

export function PiePlot({ slices, hidden, label, onPick }: Slices & { onPick: (index: number) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(0);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setSide(Math.min(el.clientWidth, el.clientHeight));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const visible = slices.filter(({ label }) => !hidden.has(label)).sort((a, b) => b.value - a.value);
  const colors = visible.map(({ color }) => color);
  // OpenUI sorts by value and starts even ramps (>2) one swatch in.
  // Keep each slice's swatch stable when other slices are hidden.
  if (colors.length > 2 && colors.length % 2 === 0) colors.unshift(colors.pop()!);
  return <div className="common-chart circular-plot" ref={stage} role="group" aria-label={label}>
    {side > 0 && <PieChart data={visible} dataKey="value" categoryKey="label"
      maxChartSize={side * circularDiameter / .90} minChartSize={0} legend={false} variant="pie" format="number"
      customPalette={colors} onClick={(row) => { if (typeof row.index === "number") onPick(row.index); }} />}
  </div>;
}
