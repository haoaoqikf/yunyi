import { useEffect, useRef, useState } from "react";
import { init, use } from "echarts/core";
import { BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { Chart } from "./client";
import { useChartColors } from "./appearance";

use([BarChart, GridComponent, TooltipComponent, CanvasRenderer]);

export default function DailyChart({ chart }: { chart: Chart }) {
  const ref = useRef<HTMLDivElement>(null);
  const [selected, select] = useState<number | null>(null);
  const days = chart.days;
  const { line, caption, grid, fontFamily } = useChartColors();
  useEffect(() => {
    if (!ref.current) return;
    const plot = init(ref.current);
    plot.setOption({
      textStyle: { fontFamily },
      grid: { left: 32, right: 12, top: 20, bottom: 30 },
      tooltip: { trigger: "axis" },
      xAxis: {
        type: "category",
        data: days.map((d) => d.date.slice(5)),
        axisLabel: { color: caption },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
        axisLabel: { color: caption },
        splitLine: { lineStyle: { color: grid } },
      },
      series: [
        {
          type: "bar",
          data: days.map((d) => d.count),
          barMaxWidth: 38,
          itemStyle: { color: line, borderRadius: [4, 4, 0, 0] },
        },
      ],
    });
    plot.on("click", (event) => select(event.dataIndex));
    const resize = new ResizeObserver(() => plot.resize());
    resize.observe(ref.current);
    return () => {
      resize.disconnect();
      plot.dispose();
    };
  }, [days, line, caption, grid, fontFamily]);
  const day = selected === null ? null : days[selected];
  return (
    <figure>
      <figcaption>每日新增事项</figcaption>
      <div ref={ref} className="plot" />
      <div className="days">
        {days.map((d, i) => (
          <button
            key={d.date}
            onClick={() => select(i)}
            aria-pressed={selected === i}
          >
            {d.date.slice(5)} · {d.covered ? d.count : "暂无数据"}
          </button>
        ))}
      </div>
      {day && (
        <section>
          <strong>
            {day.date} · {day.covered ? day.count + " 项" : "暂无数据"}
          </strong>
          <ul>
            {day.items.map((p) => (
              <li key={p.id}>{p.id}</li>
            ))}
          </ul>
        </section>
      )}
    </figure>
  );
}
