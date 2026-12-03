import { useEffect, useRef } from "react";
import { init, use } from "echarts/core";
import { BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { Bar } from "./client";
import { useChartColors } from "./appearance";

use([BarChart, GridComponent, TooltipComponent, CanvasRenderer]);

function axisTitle(label: string, unit: string) {
  return unit ? `${label}（${unit}）` : label;
}

function reading(value: number, unit: string) {
  return unit ? `${value} ${unit}` : String(value);
}

/**
 * 分类柱状图：模型给出的分类与数值，界面只负责画和读。
 * 数值同时以列表形式给出，读屏与键盘用户不必依赖画布。
 */
export default function BarCard({ part }: { part: Bar }) {
  const container = useRef<HTMLDivElement>(null);
  const { line, caption, grid } = useChartColors();

  useEffect(() => {
    if (!container.current) return;
    const plot = init(container.current);
    plot.setOption({
      animation: false,
      grid: { left: 12, right: 18, top: 12, bottom: 6, outerBoundsMode: "same" },
      tooltip: { trigger: "axis" },
      xAxis: {
        type: "category",
        data: part.categories,
        axisLabel: { color: caption, hideOverlap: true },
        axisTick: { show: false },
        axisLine: { lineStyle: { color: grid } },
      },
      yAxis: {
        type: "value",
        scale: false,
        axisTick: { show: false },
        axisLine: { show: false },
        axisLabel: { color: caption },
        splitLine: { lineStyle: { color: grid } },
      },
      series: [
        {
          type: "bar",
          data: part.values,
          barMaxWidth: 38,
          itemStyle: { color: line, borderRadius: [4, 4, 0, 0] },
        },
      ],
    });
    const resize = new ResizeObserver(() => plot.resize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      plot.dispose();
    };
  }, [part.categories, part.values, line, caption, grid]);

  return (
    <section className="reply-card" aria-label={part.title}>
      <h3>{part.title}</h3>
      <div className="curve-axis">{axisTitle(part.y_label, part.y_unit)}</div>
      <div
        ref={container}
        className="plot"
        role="img"
        aria-label={`${part.y_label}按${part.x_label}的柱状图`}
      />
      <div className="curve-axis curve-axis-x">
        {axisTitle(part.x_label, part.x_unit)}
      </div>
      <ul className="bar-readings">
        {part.categories.map((name, index) => (
          <li key={`${index}/${name}`}>
            {name} · {reading(part.values[index], part.y_unit)}
          </li>
        ))}
      </ul>
    </section>
  );
}
