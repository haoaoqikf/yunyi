import { useEffect, useMemo, useRef, useState } from "react";
import { use, type ECElementEvent, type EChartsCoreOption } from "echarts/core";
import { LineChart } from "echarts/charts";
import { GridComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import { ChartView } from "./ChartView";
import { chartText, chartTooltip, useChartColors } from "./theme";

import "./annual.css";

use([LineChart, GridComponent, MarkLineComponent, TooltipComponent]);

export interface TrendSeries {
  name: string;
  color: string;
  dash: boolean;
  points: [number, number | null][];
}

function ticks(first: number, last: number, width: number) {
  if (first === last) return [first];
  const budget = Math.max(2, Math.floor((width - 46) / 72));
  const step = [1, 2, 5, 10, 20, 25, 50, 100].find(value => value >= (last - first) / (budget - 1)) ?? 100;
  const result = [first];
  const clear = ((last - first) * 48) / Math.max(width - 50, 48);
  for (let year = Math.ceil(first / step) * step; year < last; year += step) {
    if (year - first > clear && last - year > clear) result.push(year);
  }
  result.push(last);
  return result;
}

/** 时间坐标使用实际年份；边缘完整显示，不把年份当作可截断的类别名。 */
export default function AnnualTrendChart({ first, last, series, label, onYear, includeZero = false, legend = false, linkedYear }: {
  first: number; last: number; series: TrendSeries[]; label: string;
  onYear: (year: number, seriesIndex: number) => void; includeZero?: boolean; legend?: boolean;
  /** Omitted for standalone charts; null enables explicit period picking without preselecting a year. */
  linkedYear?: number | null;
}) {
  const theme = useChartColors();
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  const marks = useMemo(() => ticks(first, last, width), [first, last, width]);
  const options = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    textStyle: chartText(theme),
    color: series.map(item => item.color),
    grid: { left: 10, right: 42, top: 14, bottom: 10 },
    tooltip: { ...chartTooltip(theme), trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: theme.caption, width: 1, type: "dotted" } } },
    xAxis: {
      type: "value", min: first === last ? first - 1 : first, max: first === last ? first + 1 : last,
      interval: 1, axisLabel: { show: false }, axisTick: { show: false },
      splitLine: { show: false }, axisLine: { show: false },
      axisPointer: { snap: true, label: { formatter: ({value}: {value: number}) => String(Math.round(value)) } },
    },
    yAxis: {
      type: "value", ...(includeZero ? { min: 0 } : { scale: true }), splitNumber: 4, position: "right",
      axisTick: { show: false }, axisLine: { show: false },
      axisLabel: { ...chartText(theme), fontSize: 11, margin: 9,
        formatter: (v: number) => Math.abs(v) >= 10000 ? `${+(v / 10000).toFixed(1)}万` : String(v) },
      splitLine: { lineStyle: { color: theme.grid, width: 1 } },
    },
    series: series.map((item, index) => {
      const points = item.points.flatMap((point, i) => {
        const previous = item.points[i - 1];
        // A single empty point breaks the line across missing annual data.
        // Existing null observations already break the line on either side.
        return previous && previous[1] !== null && point[1] !== null && point[0] - previous[0] > 1
          ? [[previous[0] + 1, null] as [number, null], point] : [point];
      });
      return {
        name: item.name, type: "line", data: points, connectNulls: false,
        // 线段仍在缺值处分开；孤立观测需要自己的点，否则画布上会消失。
        showSymbol: true,
        symbol: (_value: unknown, { dataIndex }: { dataIndex: number }) =>
          points[dataIndex]?.[1] != null
          && (linkedYear !== undefined || (points[dataIndex - 1]?.[1] == null && points[dataIndex + 1]?.[1] == null))
            ? "circle" : "none",
        symbolSize: (_value: unknown, { dataIndex }: { dataIndex: number }) =>
          linkedYear === undefined || linkedYear === points[dataIndex]?.[0] ? 6 : 4,
        ...(index === 0 && linkedYear != null ? { markLine: {
          silent: true, symbol: ["none", "none"], label: { show: false },
          lineStyle: { color: theme.caption, width: 1, type: "dashed" },
          data: [{ xAxis: linkedYear }],
        } } : {}),
        lineStyle: { width: 2.25, cap: "round", join: "round", type: item.dash ? "dashed" : "solid" },
        emphasis: { focus: "none" },
      };
    }),
  }), [first, last, series, theme, includeZero, linkedYear]);
  function pick(event: ECElementEvent) {
    if (Array.isArray(event.value) && Number.isInteger(event.value[0]) && event.value[1] != null) onYear(event.value[0] as number, event.seriesIndex ?? 0);
  }
  return <div className="annual-chart" role="group" aria-label={label} data-selected-year={linkedYear ?? undefined} ref={frame}>
    <ChartView options={options} label={label} onPointClick={pick} />
    <div className="annual-chart-ticks" aria-hidden="true">
      {marks.map((year, index) => <span key={year} data-year={year}
        data-edge={marks.length === 1 ? "only" : index === 0 ? "start" : index === marks.length - 1 ? "end" : undefined}
        style={{ left: `${first === last ? 50 : (year - first) * 100 / (last - first)}%` }}>{year}</span>)}
    </div>
    {legend && <ul className="annual-chart-key" aria-label="图例">
      {series.map((item, i) => <li key={i}><span aria-hidden="true" style={{ borderColor: item.color, borderStyle: item.dash ? "dashed" : "solid" }} />{item.name}</li>)}
    </ul>}
  </div>;
}
