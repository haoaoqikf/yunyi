import { PieChart } from "@openuidev/react-ui/Charts/PieChart";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../components/Button";

// Both renderers size the outer circle against the same plot slot.
export const circularDiameter = .82;

type Slice = { label: string; value: number; color: string; index: number };
type Slices = { slices: Slice[]; hidden: ReadonlySet<string>; label: string };

const portion = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });

function visibleProportions(slices: Slice[], hidden: ReadonlySet<string>) {
  const visible = slices.filter(slice => !hidden.has(slice.label));
  const scale = Math.max(0, ...visible.map(slice => slice.value));
  if (!scale) return [];
  const normalizedTotal = visible.reduce((total, slice) => total + slice.value / scale, 0);
  return visible.map(slice => ({...slice, share: slice.value / scale / normalizedTotal}));
}

export function ringFocus(slices: Slice[], hidden: ReadonlySet<string>, preferred?: string) {
  const visible = visibleProportions(slices, hidden).filter(slice => slice.value > 0);
  const selected = visible.find(slice => slice.label === preferred);
  const maximum = Math.max(0, ...visible.map(slice => slice.value));
  const leaders = visible.filter(slice => slice.value === maximum);
  return selected ?? (leaders.length === 1 ? leaders[0] : undefined);
}

export function CircularLegend({ slices, hidden, label, onToggle, unit, focus, compactPercent }: Slices & {
  onToggle: (name: string) => void; unit?: string; focus?: string; compactPercent?: boolean;
}) {
  const shares = new Map(visibleProportions(slices, hidden).map(slice => [slice.label, slice.share]));
  return <div className="circular-legend circular-details" role="group" aria-label={label}>
    {slices.map(({ label: name, color, value }) => {
      const shown = !hidden.has(name);
      const ratio = shares.get(name);
      const share = ratio === undefined ? undefined : portion.format(ratio);
      const samePercent = compactPercent && unit?.trim() === "%" && share === `${value}%`;
      return <Button key={name} variant="quiet" aria-pressed={shown} aria-label={name}
        data-circular-focus={name === focus ? "" : undefined} data-share-only={samePercent ? "" : undefined}
        aria-description={[samePercent ? undefined : `${value}${unit ? " " + unit : ""}`, share ? `占当前显示数据 ${share}` : undefined].filter(Boolean).join("，") || undefined} onClick={() => onToggle(name)}>
        <i aria-hidden="true" style={{ backgroundColor: color }} />
        <span className="circular-category">{name}</span>
        {!samePercent && <span className="circular-amount" aria-hidden="true">{value}{unit ? ` ${unit}` : ""}</span>}
        {share && <span className="circular-share" aria-hidden="true">{share}</span>}
      </Button>;
    })}
  </div>;
}

export function RingFocus({focus}: {focus: ReturnType<typeof ringFocus>}) {
  if (!focus) return null;
  return <span className="ring-focus" role="img" aria-label={`${focus.label}，占当前显示数据 ${portion.format(focus.share)}`}>
    <span title={focus.label}>{focus.label}</span>
    <strong>{portion.format(focus.share)}</strong>
  </span>;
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
