/** 面板图表：折线、柱状、面积、散点、饼图，数据随参数即时重算。 */

import { useEffect, useMemo, useRef } from "react";
import { init, use, type EChartsType } from "echarts/core";
import { BarChart, LineChart, PieChart, ScatterChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { PanelSeries, PanelSequence } from "../client";
import { useChartColors } from "../appearance";
import { evaluate, type Scope } from "./expr";
import { formatValue, humanNumber } from "./format";
import { usePanel } from "./runtime";
import { useSelection } from "./selection";

use([
  LineChart,
  BarChart,
  ScatterChart,
  PieChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
]);

type ChartKind = "line" | "bar" | "area" | "scatter" | "pie";
interface ChartNode {
  kind: ChartKind;
  x: { label: string; unit?: string };
  legend?: boolean;
  stack?: boolean;
  horizontal?: boolean;
  categories?: string[];
  series: PanelSeries[];
  select?: "point" | "series";
  title?: string;
}

interface Data {
  categories: string[];
  series: { label: string; data: (number | null)[] }[];
  points: { label: string; points: [number, number][] }[];
  pie: { name: string; value: number }[];
  truncated: boolean;
}

const MAX_POINTS = 120;

function sequenceValues(sequence: PanelSequence, scope: Scope): (number | null)[] {
  const end = evaluate(
    typeof sequence.to === "number" ? sequence.to : sequence.to.ast ?? sequence.to,
    scope,
  );
  if (typeof end !== "number" || !Number.isFinite(end)) return [];
  const values: (number | null)[] = [];
  for (let index = 0; index <= MAX_POINTS; index++) {
    const x = sequence.from + index * sequence.step;
    if (sequence.step > 0 && x > end + 1e-9) break;
    if (sequence.step < 0 && x < end - 1e-9) break;
    const value = evaluate(sequence.ast, { ...scope, [sequence.each]: x });
    values.push(typeof value === "number" ? value : null);
  }
  return values;
}

function buildData(node: ChartNode, scope: Scope): Data {
  const empty = { categories: [], series: [], points: [], pie: [], truncated: false };
  if (node.kind === "scatter") {
    return {
      ...empty,
      points: node.series.map((series) => ({
        label: series.label,
        points: series.points ?? [],
      })),
    };
  }
  const sequences = node.series.filter(
    (series): series is PanelSeries & { values: PanelSequence } =>
      !!series.values && !Array.isArray(series.values),
  );
  if (sequences.length) {
    const first = sequences[0].values;
    const samples = sequenceValues(first, scope);
    const values = samples.slice(0, MAX_POINTS);
    const categories = values.map((_, index) =>
      humanNumber(first.from + index * first.step),
    );
    const series = node.series.map((item) => {
      const sampled = item.values === first ? values : item.values && !Array.isArray(item.values)
        ? sequenceValues(item.values, scope)
        : [];
      return { label: item.label, data: values.map((_, index) => sampled[index] ?? null) };
    });
    return {
      categories,
      series,
      points: [],
      pie: [],
      truncated: samples.length > MAX_POINTS,
    };
  }
  if (node.kind === "pie") {
    const values = node.series[0]?.values;
    const list = Array.isArray(values) ? values : [];
    return {
      ...empty,
      pie: (node.categories ?? []).map((name, index) => ({
        name,
        value: list[index] ?? 0,
      })),
    };
  }
  return {
    ...empty,
    categories: node.categories ?? [],
    series: node.series.map((series) => ({
      label: series.label,
      data: Array.isArray(series.values) ? series.values : [],
    })),
  };
}

function axisTitle(label: string, unit?: string) {
  return unit ? `${label}（${unit}）` : label;
}

export function PanelChartNode({
  node,
  path,
}: {
  node: ChartNode;
  path: string;
}) {
  const { scope } = usePanel();
  const { selection, select } = useSelection();
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<EChartsType | null>(null);
  const data = useMemo(() => buildData(node, scope), [node, scope]);
  const colors = useChartColors();
  const palette = colors.series.join(",");

  function selectPoint(clicked: { dataIndex?: number; seriesIndex?: number; name?: string }) {
    if (!node.select) return;
    const current = data;
    if (node.kind === "pie") {
      const item = clicked.dataIndex === undefined
        ? current.pie.find((slice) => slice.name === clicked.name)
        : current.pie[clicked.dataIndex];
      if (item) {
        select({
          path,
          label: `${item.name} · ${formatValue(item.value)}`,
        });
      }
      return;
    }
    if (clicked.dataIndex === undefined) return;
    if (node.kind === "scatter") {
      const series = current.points[clicked.seriesIndex ?? 0];
      const point = series?.points[clicked.dataIndex];
      if (series && point) {
        select({
          path,
          label: `${series.label} · (${humanNumber(point[0])}, ${humanNumber(point[1])})`,
        });
      }
      return;
    }
    const category = current.categories[clicked.dataIndex];
    const series = current.series[clicked.seriesIndex ?? 0];
    if (category === undefined || !series) return;
    if (node.select === "series") {
      select({
        path,
        label: `${series.label} · 共 ${current.categories.length} 项`,
      });
      return;
    }
    const value = series.data[clicked.dataIndex];
    select({
      path,
      label: `${series.label} · ${category} · ${formatValue(value)}`,
    });
  }
  const selectLatestPoint = useRef(selectPoint);
  selectLatestPoint.current = selectPoint;

  useEffect(() => {
    if (!container.current) return;
    const plot = init(container.current);
    instance.current = plot;
    plot.on("click", (event) => selectLatestPoint.current(event));
    const resize = new ResizeObserver(() => plot.resize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      plot.dispose();
      instance.current = null;
    };
  }, []);

  useEffect(() => {
    const plot = instance.current;
    if (!plot) return;
    const palette = colors.series;
    const legend = {
      show: node.legend ?? node.series.length > 1,
      textStyle: { color: colors.caption },
      top: 0,
    };
    const grid = { left: 40, right: 16, top: legend.show ? 28 : 12, bottom: 26 };
    if (node.kind === "pie") {
      plot.setOption(
        {
          animation: false,
          tooltip: { trigger: "item" },
          legend,
          series: [
            {
              type: "pie",
              radius: ["18%", "68%"],
              center: ["50%", "55%"],
              data: data.pie,
              label: { color: colors.caption },
              itemStyle: { borderWidth: 0 },
              color: palette,
            },
          ],
        },
        { notMerge: true },
      );
      return;
    }
    if (node.kind === "scatter") {
      plot.setOption(
        {
          animation: false,
          tooltip: { trigger: "item" },
          legend,
          grid,
          xAxis: {
            type: "value",
            name: axisTitle(node.x.label, node.x.unit),
            nameTextStyle: { color: colors.caption },
            axisLabel: { color: colors.caption },
            splitLine: { show: false },
          },
          yAxis: {
            type: "value",
            axisLabel: { color: colors.caption },
            splitLine: { lineStyle: { color: colors.grid } },
          },
          series: data.points.map((series, index) => ({
            type: "scatter",
            name: series.label,
            data: series.points,
            symbolSize: 9,
            itemStyle: { color: palette[index % palette.length] },
          })),
        },
        { notMerge: true },
      );
      return;
    }
    const categoryAxis = {
      type: "category" as const,
      data: data.categories,
      name: axisTitle(node.x.label, node.x.unit),
      nameLocation: "middle" as const,
      nameGap: 22,
      nameTextStyle: { color: colors.caption },
      axisLabel: { color: colors.caption, hideOverlap: true },
      axisLine: { lineStyle: { color: colors.grid } },
    };
    const valueAxis = {
      type: "value" as const,
      scale: node.kind !== "bar",
      axisLabel: { color: colors.caption },
      splitLine: { lineStyle: { color: colors.grid } },
    };
    plot.setOption(
      {
        animation: false,
        tooltip: { trigger: "axis" },
        legend,
        grid,
        xAxis: node.horizontal ? valueAxis : categoryAxis,
        yAxis: node.horizontal ? categoryAxis : valueAxis,
        series: data.series.map((series, index) => ({
          type: node.kind === "bar" ? "bar" : "line",
          name: series.label,
          data: series.data,
          stack: node.stack ? "total" : undefined,
          smooth: false,
          symbol: "circle",
          symbolSize: 4,
          barMaxWidth: 28,
          itemStyle: {
            color: palette[index % palette.length],
            borderRadius: node.kind === "bar" ? [4, 4, 0, 0] : undefined,
          },
          lineStyle: { color: palette[index % palette.length] },
          areaStyle:
            node.kind === "area" ? { opacity: 0.18 } : undefined,
        })),
      },
      { notMerge: true },
    );
  }, [data, node, colors.caption, colors.grid, palette]);

  const readout = useMemo(() => {
    if (node.kind === "pie") {
      return {
        columns: ["分类", "数值"],
        rows: data.pie.map((item) => [item.name, formatValue(item.value)]),
      };
    }
    if (node.kind === "scatter") {
      return {
        columns: ["系列", node.x.label, "数值"],
        rows: data.points.flatMap((series) =>
          series.points.map((point) => [
            series.label,
            humanNumber(point[0]),
            humanNumber(point[1]),
          ]),
        ),
      };
    }
    return {
      columns: [node.x.label, ...data.series.map((series) => series.label)],
      rows: data.categories.map((category, index) => [
        category,
        ...data.series.map((series) => formatValue(series.data[index])),
      ]),
    };
  }, [data, node]);

  const scatterRows = node.kind === "scatter"
    ? data.points.flatMap(({ points }, seriesIndex) =>
      points.map((_, dataIndex) => ({ seriesIndex, dataIndex })))
    : [];

  return (
    <figure className="panel-chart" aria-label={node.title ?? "图表"}>
      {node.title && <figcaption>{node.title}</figcaption>}
      <div
        ref={container}
        className="plot"
        role="img"
        aria-label={`${node.title ?? axisTitle(node.x.label, node.x.unit)}（${node.kind}）`}
      />
      {data.truncated && <p className="panel-note">数据点过多，只显示前 120 项。</p>}
      {selection?.path === path && (
        <output className="panel-selection">已选：{selection.label}</output>
      )}
      <details className="panel-readout">
        <summary>数据</summary>
        <div className="table-scroll">
          <table aria-label="图表数据">
            <thead>
              <tr>
                {readout.columns.map((column) => (
                  <th key={column} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {readout.rows.map((row, index) => (
                <tr key={index}>
                  {row.map((cell, column) => {
                    const isValue = column === row.length - 1 || (node.kind !== "scatter" && column > 0);
                    return (
                      <td key={column} data-numeric={isValue || (node.kind === "scatter" && column === 1)}>
                        {node.select && isValue ? (
                          <button className="quiet chart-data-point" type="button"
                            aria-label={`选择 ${row[0]} · ${readout.columns[column]} ${cell}`}
                            onClick={() => selectPoint(scatterRows[index] ?? {
                              dataIndex: index,
                              seriesIndex: column - 1,
                            })}>
                            {cell}
                          </button>
                        ) : cell}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
