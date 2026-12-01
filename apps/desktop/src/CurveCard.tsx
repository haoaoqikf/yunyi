import { useEffect, useRef, useState } from "react";
import { ChartLine } from "lucide-react";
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
  const [selected, select] = useState(0);
  const { line, selected: pointColor, caption, grid } = useChartColors();
  const index = Math.min(selected, part.points.length - 1);
  const [x, y] = part.points[index];

  useEffect(() => {
    if (!container.current) return;
    const plot = init(container.current);
    instance.current = plot;
    plot.on("click", "series.line", (event) => select(event.dataIndex));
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
        top: 12,
        outerBoundsMode: "same",
      },
      xAxis: {
        type: "value",
        scale: true,
        axisLabel: { color: caption },
        splitLine: { lineStyle: { color: grid } },
      },
      yAxis: {
        type: "value",
        scale: true,
        axisLabel: { color: caption },
        splitLine: { lineStyle: { color: grid } },
      },
      series: [
        {
          type: "line",
          smooth: false,
          symbol: "circle",
          symbolSize: 8,
          itemStyle: { color: line },
          data: part.points.map((point, i) =>
            i === index
              ? {
                  value: point,
                  symbolSize: 13,
                  itemStyle: { color: pointColor },
                }
              : point,
          ),
        },
      ],
    });
  }, [part.points, index, line, pointColor, caption, grid]);

  return (
    <section className="reply-card" aria-label={part.title}>
      <h3>
        <ChartLine size={17} />
        {part.title}
      </h3>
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
