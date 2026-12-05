import { LineChart } from "@openuidev/react-ui/Charts/LineChart";
import { AreaChart } from "@openuidev/react-ui/Charts/AreaChart";
import { BarChart } from "@openuidev/react-ui/Charts/BarChart";
import { PieChart } from "@openuidev/react-ui/Charts/PieChart";
import { ScatterChart } from "@openuidev/react-ui/Charts/ScatterChart";
import "@openuidev/react-ui/styles/charts.css";
import "./common.css";
import { useEffect, useRef, useState } from "react";

type Values = Record<string, string | number | null>;
export type CommonData =
  | { kind: "line" | "area" | "bar"; rows: Values[]; key: string; stacked: boolean; horizontal: boolean }
  | { kind: "pie" | "ring"; rows: { label: string; value: number }[] }
  | { kind: "scatter"; sets: { name: string; data: { x: number; y: number | null }[] }[] };

export function CommonChart({ chart, label, xLabel, yLabel, colors, legend, select }: {
  chart: CommonData; label: string; xLabel: string; yLabel: string; colors: string[]; legend: boolean;
  select: (index: number, series: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(420);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const height = Math.round(Math.min(320, Math.max(208, width * .56)));
  // The vendor samples from the middle of a ramp; pass a singleton for one
  // series so the Yunyi primary blue stays primary in every chart.
  const count = "key" in chart ? chart.rows.length ? Object.keys(chart.rows[0]!).length - 1 : 0 : chart.kind === "scatter" ? chart.sets.length : chart.rows.length;
  const palette = count <= 1 ? colors.slice(0, 1) : count === 2 ? colors.slice(0, 2) : colors;
  const axes = { xAxisLabel: xLabel, yAxisLabel: yLabel, height, customPalette: palette, legend };
  const rowClick = (_: Values, index: number) => select(index, 0);
  return <div className="common-chart" ref={container} role="group" aria-label={label}>
    {chart.kind === "scatter" ? <>
      {!legend && <div className="chart-axis-label">{yLabel}</div>}
      <ScatterChart {...axes} data={chart.sets} onClick={(_, __, series, point) => select(point, series)} />
      {!legend && <div className="chart-axis-label chart-axis-x">{xLabel}</div>}
    </>
    : chart.kind === "pie" || chart.kind === "ring" ? <PieChart data={chart.rows} dataKey="value" categoryKey="label"
      height={height} maxChartSize={Math.min(210, height - 44)} legend={legend} legendVariant="default" variant={chart.kind === "ring" ? "donut" : "pie"} format="number"
      customPalette={palette} onClick={rowClick} />
    : "key" in chart && (chart.kind === "bar"
      ? <BarChart {...axes} data={chart.rows} categoryKey={chart.key} condensed barRadius={4} maxBarWidth={40}
          variant={chart.stacked ? "stacked" : "grouped"} orientation={chart.horizontal ? "horizontal" : "vertical"}
          internalLine={false} yTickCount={4} onClick={rowClick} />
      : chart.kind === "line"
        ? <LineChart {...axes} data={chart.rows} categoryKey={chart.key} condensed variant="linear" crosshair
            yTickCount={4} onClick={rowClick} />
        : <AreaChart {...axes} data={chart.rows} categoryKey={chart.key} condensed variant="linear" crosshair
            stacked={chart.stacked} yTickCount={4} onClick={rowClick} />)}
  </div>;
}
