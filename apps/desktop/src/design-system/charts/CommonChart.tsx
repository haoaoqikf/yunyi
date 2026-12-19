import { LineChart } from "@openuidev/react-ui/Charts/LineChart";
import { AreaChart } from "@openuidev/react-ui/Charts/AreaChart";
import { ScatterChart } from "@openuidev/react-ui/Charts/ScatterChart";
import "@openuidev/react-ui/styles/charts.css";
import "./common.css";
import { useEffect, useRef, useState, type CSSProperties } from "react";

type Values = Record<string, string | number | null>;
export type CommonData =
  | { kind: "line" | "area"; rows: Values[]; key: string; stacked: boolean }
  | { kind: "scatter"; sets: { name: string; data: { x: number; y: number | null }[] }[] };

export function CommonChart({ chart, label, xLabel, yLabel, colors, legend, select }: {
  chart: CommonData; label: string; xLabel: string; yLabel: string; colors: string[]; legend: boolean;
  select: (index: number, series: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [{width, ceiling}, setSize] = useState({width:420, ceiling:320});
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry?.contentRect.width) return;
      const width = Math.round(entry.contentRect.width);
      const limit = Number.parseInt(getComputedStyle(entry.target).getPropertyValue("--common-chart-max-height"), 10);
      const ceiling = Number.isFinite(limit) ? limit : 320;
      setSize(previous => previous.width === width && previous.ceiling === ceiling ? previous : {width, ceiling});
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  // The vendor includes different amounts of space below categorical and
  // numeric tick labels. Adapt its input so both labels land on one rail.
  const tail = chart.kind === "scatter" ? 10 : 4;
  const height = Math.round(Math.min(ceiling, Math.max(208, width * .56))) - tail;
  // The vendor samples from the middle of a ramp; pass a singleton for one
  // series so the Yunyi primary blue stays primary in every chart.
  const count = "key" in chart ? chart.rows.length ? Object.keys(chart.rows[0]!).length - 1 : 0 : chart.sets.length;
  const palette = count <= 1 ? colors.slice(0, 1) : count === 2 ? colors.slice(0, 2) : colors;
  const sparseLine = "key" in chart && chart.rows.length <= 8 && count === 1;
  const lastIsObserved = chart.kind === "line" && sparseLine && chart.rows.length > 1 &&
    Object.entries(chart.rows.at(-1)!).some(([key, value]) => key !== chart.key && typeof value === "number");
  const sparseScatter = "sets" in chart && chart.sets.reduce((sum, set) => sum + set.data.length, 0) <= 12;
  const axes = { xAxisLabel: xLabel, yAxisLabel: yLabel, height, customPalette: palette, legend, fitLegendInHeight: false };
  const rowClick = (_: Values, index: number) => select(index, 0);
  return <div className="common-chart" ref={container} role="group" aria-label={label}
    data-reading-line={chart.kind === "line" || undefined} data-line-endpoint={lastIsObserved || undefined}
    style={{"--common-series-primary": palette[0]} as CSSProperties}>
    {chart.kind === "scatter" ? <>
      {yLabel && <div className="chart-axis-label">{yLabel}</div>}
      <div className="scatter-stage">
        <ScatterChart {...axes} xAxisLabel={legend ? xLabel : undefined} yAxisLabel={undefined} dotRadius={sparseScatter ? 4 : 3}
          data={chart.sets} onClick={(_, __, series, point) => select(point, series)} />
      </div>
      {!legend && xLabel && <div className="chart-axis-label chart-axis-x">{xLabel}</div>}
    </>
    : "key" in chart && (chart.kind === "line"
        ? <LineChart {...axes} data={chart.rows} categoryKey={chart.key} condensed variant="linear" crosshair
            yTickCount={4} showDots={sparseLine} dotRadius={3} onClick={rowClick} />
        : <AreaChart {...axes} data={chart.rows} categoryKey={chart.key} condensed variant="linear" crosshair
            stacked={chart.stacked} yTickCount={4} onClick={rowClick} />)}
  </div>;
}
