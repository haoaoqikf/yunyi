import { useMemo, useState } from "react";
import { use } from "echarts/core";
import { BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import type { Chart } from "./client";
import { ChartView } from "./design-system/charts/ChartView";
import { chartText, chartTooltip, useChartColors } from "./design-system/charts/theme";

use([BarChart, GridComponent, TooltipComponent]);

export default function DailyChart({ chart }: { chart: Chart }) {
  const [selected, select] = useState<number | null>(null);
  const days = chart.days;
  const colors = useChartColors();
  const options = useMemo(() => ({
      textStyle: chartText(colors),
      grid: { left: 12, right: 10, top: 22, bottom: 14, containLabel: true },
      tooltip: { trigger: "axis", ...chartTooltip(colors) },
      xAxis: {
        type: "category",
        data: days.map((d) => d.date.slice(5)),
        axisTick: { show: false },
        axisLine: { lineStyle: { color: colors.grid } },
        axisLabel: { ...chartText(colors), hideOverlap: true, margin: 8 },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
        splitNumber: 4,
        axisLine: { show: false },
        axisLabel: { ...chartText(colors), hideOverlap: true, margin: 8 },
        splitLine: { lineStyle: { color: colors.grid } },
      },
      series: [
        {
          type: "bar",
          data: days.map((d) => d.count),
          barMaxWidth: 38,
          itemStyle: { color: colors.line, borderRadius: [4, 4, 0, 0] },
        },
      ],
  }), [days, colors]);
  const day = selected === null ? null : days[selected];
  return (
    <figure className="daily-chart">
      <figcaption className="figure-heading">每日新增事项</figcaption>
      <ChartView options={options} onPointClick={(event) => select(event.dataIndex)} />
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
