import { useEffect, useRef } from "react";
import { init, use, type EChartsType } from "echarts/core";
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
export default function BarCard({ part, streaming = false }: { part: Bar; streaming?: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<EChartsType | null>(null);
  const painted = useRef(false);
  const { line, caption, grid } = useChartColors();

  useEffect(() => {
    if (!container.current) return;
    const plot = init(container.current);
    instance.current = plot;
    const resize = new ResizeObserver(() => plot.resize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      plot.dispose();
      instance.current = null;
      painted.current = false;
    };
  }, []);

  useEffect(() => {
    const plot = instance.current;
    if (!plot) return;
    const animated = streaming && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const entrance = animated && !painted.current;
    const low = Math.min(0, ...part.values);
    const high = Math.max(0, ...part.values);
    // 分别计算两端，避免先算 high-low 导致极端有限数值溢出。
    const margin = Math.max(high * .08 - low * .08, 1e-6);
    const upper = low === 0 && high === 0 ? 1 : Math.min(Number.MAX_VALUE, high + margin);
    plot.setOption({
      animation: animated,
      animationDuration: 300,
      animationDurationUpdate: 180,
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
        min: animated ? (low < 0 ? Math.max(-Number.MAX_VALUE, low - margin) : 0) : undefined,
        max: animated ? (high > 0 || low === 0 ? upper : 0) : undefined,
        axisTick: { show: false },
        axisLine: { show: false },
        axisLabel: { color: caption },
        splitLine: { lineStyle: { color: grid } },
      },
      series: [
        {
          id: "reply-bars",
          type: "bar",
          data: entrance ? [] : part.values,
          barMaxWidth: 38,
          itemStyle: { color: line, borderRadius: [4, 4, 0, 0] },
        },
      ],
    });
    if (!entrance) {
      painted.current = true;
      return;
    }
    // 第一帧只绘制已知坐标；下一帧更新同一个实例，不填充假数据。
    let paint = 0;
    const prepare = requestAnimationFrame(() => {
      paint = requestAnimationFrame(() => {
        plot.setOption({ series: [{ id: "reply-bars", data: part.values }] });
        painted.current = true;
      });
    });
    return () => {
      cancelAnimationFrame(prepare);
      cancelAnimationFrame(paint);
    };
  }, [part.categories, part.values, line, caption, grid, streaming]);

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
