import { useEffect, useMemo, useRef, useState } from "react";
import { init, use, type EChartsType } from "echarts/core";
import { LineChart } from "echarts/charts";
import { GridComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { Curve } from "./client";
import { useChartColors } from "./appearance";

use([LineChart, GridComponent, CanvasRenderer]);

function axisTitle(label: string, unit: string) {
  return unit ? `${label}（${unit}）` : label;
}

export default function CurveCard({ part }: { part: Curve }) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<EChartsType | null>(null);
  const [selected, select] = useState<number | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const isYear = part.x_label === "年份" || (part.x_label === "年" && part.x_unit === "年");
  const markers = useMemo(() => {
    if (!isYear) return new Set<number>();
    const peak = part.points.reduce((highest, point, i) =>
      point[1] > part.points[highest][1] ? i : highest, 0);
    return new Set([peak, part.points.length - 1]);
  }, [isYear, part.points]);
  const { line, selected: pointColor, caption, grid } = useChartColors();
  const last = part.points.length - 1;
  const index = Math.min(selected ?? (isYear ? last : 0), last);
  const [x, y] = part.points[Math.min(preview ?? index, last)];

  useEffect(() => {
    if (!container.current) return;
    const plot = init(container.current);
    instance.current = plot;
    plot.on("click", "series.line", (event) => select(event.dataIndex));
    plot.on("mouseover", "series.line", (event) => setPreview(event.dataIndex));
    plot.on("globalout", () => setPreview(null));
    const observer = new ResizeObserver(() => plot.resize());
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      plot.dispose();
      instance.current = null;
    };
  }, []);

  useEffect(() => {
    instance.current?.setOption({
      animation: false,
      grid: {
        left: 12,
        right: 18,
        bottom: 6,
        top: isYear ? 26 : 12,
        outerBoundsMode: "same",
      },
      xAxis: {
        type: "value",
        scale: true,
        min: isYear ? "dataMin" : undefined,
        max: isYear ? "dataMax" : undefined,
        minInterval: isYear ? 1 : undefined,
        axisLabel: { color: caption, hideOverlap: true, ...(isYear && { formatter: (value: number) => String(value) }) },
        axisTick: { show: false },
        axisLine: { lineStyle: { color: grid } },
        splitLine: { show: false },
      },
      yAxis: {
        type: "value",
        scale: true,
        axisLabel: { color: caption },
        axisTick: { show: false },
        axisLine: { show: false },
        splitLine: { lineStyle: { color: grid } },
      },
      series: [
        {
          type: "line",
          smooth: false,
          symbol: "circle",
          symbolSize: 4,
          lineStyle: { width: 2 },
          itemStyle: { color: line },
          data: part.points.map((point, i) => {
            const active = i === index && (selected !== null || !isYear);
            const landmark = markers.has(i);
            if (!active && !landmark) return point;
            return {
              value: point,
              symbolSize: active ? 9 : 8,
              itemStyle: { color: active ? pointColor : line },
              label: landmark ? {
                show: true,
                color: caption,
                position: i === last ? "bottom" : "top",
                formatter: String(point[0]),
              } : undefined,
            };
          }),
        },
      ],
    });
  }, [part.points, index, last, selected, isYear, markers, line, pointColor, caption, grid]);

  return (
    <section className="reply-card" aria-label={part.title}>
      <h3>{part.title}</h3>
      <div className="curve-axis">{axisTitle(part.y_label, part.y_unit)}</div>
      <div
        ref={container}
        className="plot"
        role="img"
        aria-label={`${part.y_label}随${part.x_label}变化的曲线`}
      />
      <div className="curve-axis curve-axis-x">
        {axisTitle(part.x_label, part.x_unit)}
      </div>
      <div className="curve-reader">
        <label>
          选择数据点
          <select
            value={index}
            onChange={(e) => select(Number(e.target.value))}
          >
            {part.points.map(([value], i) => (
              <option key={value} value={i}>
                {part.x_label} {value} {part.x_unit}
              </option>
            ))}
          </select>
        </label>
        <output aria-label="所选数据点">
          {part.x_label} {x} {part.x_unit} · {part.y_label} {y} {part.y_unit}
        </output>
      </div>
    </section>
  );
}
