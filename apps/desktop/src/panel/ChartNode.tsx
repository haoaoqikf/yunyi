/** 声明式统计图：仅由验证后的数据生成 ECharts 配置。 */

import { useEffect, useMemo, useRef } from "react";
import { init, use, type EChartsType } from "echarts/core";
import { BarChart, BoxplotChart, HeatmapChart, LineChart, PieChart, ScatterChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { useChartColors } from "../appearance";
import { buildChartData, type ChartNode } from "./chartData";
import { usePanel } from "./runtime";
import { useSelection } from "./selection";

use([
  LineChart, BarChart, BoxplotChart, ScatterChart, PieChart, HeatmapChart,
  GridComponent, LegendComponent, TooltipComponent, VisualMapComponent, CanvasRenderer,
]);

const labels: Record<ChartNode["kind"], string> = {
  line: "折线图", bar: "柱状图", area: "面积图", scatter: "散点图",
  mixed: "柱线组合图", histogram: "直方图", heatmap: "热力图", pie: "饼图", ring: "环形图", boxplot: "箱线图",
};

type Data = ReturnType<typeof buildChartData>;
type Colors = ReturnType<typeof useChartColors>;
type Point = { dataIndex?: number; seriesIndex?: number; dimension?: number };
const boxDimensions = ["下须", "第一四分位", "中位数", "第三四分位", "上须"];
type Choice = { label: string; series?: string };
type TableRow = { labels: string[]; values: { value: number | null; point?: Point }[] };

function axisTitle(label: string, unit?: string) {
  return unit ? `${label}（${unit}）` : label;
}

function chartNumber(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "—";
}

function displayValue(value: number | null | undefined, unit?: string) {
  const text = chartNumber(value);
  return unit && text !== "—" ? `${text} ${unit}` : text;
}

function valueUnit(node: ChartNode, unit?: string) {
  if (node.kind === "histogram") return node.y?.unit;
  return unit || (node.kind === "heatmap" ? undefined : node.y?.unit)
    || node.series.find((series) => !!series.unit)?.unit;
}

function axisOptions(node: ChartNode, data: Data, colors: Colors) {
  const axisLabel = { color: colors.caption, hideOverlap: true };
  const title = { nameTextStyle: { color: colors.caption } };
  const xTitle = axisTitle(node.x.label, node.x.unit);
  const yTitle = axisTitle(node.y?.label ?? (node.kind === "histogram" ? "频数" : "数值"), node.kind === "heatmap" ? node.y?.unit : node.y?.unit ?? valueUnit(node));
  const category = (labels: string[], name: string) => ({
    type: "category", data: labels, name, nameLocation: "middle", nameGap: 29,
    axisLabel, axisLine: { lineStyle: { color: colors.grid } }, ...title,
  });
  const value = (name: string, showGrid: boolean, scale: boolean) => ({
    type: "value", name, scale, axisLabel: { ...axisLabel, formatter: chartNumber }, ...title,
    splitLine: { show: showGrid, lineStyle: { color: colors.grid } },
  });
  const count = node.kind === "bar" || node.kind === "mixed" || node.kind === "histogram";
  if (data.mode === "numeric") {
    return { xAxis: value(xTitle, false, true), yAxis: value(yTitle, true, true) };
  }
  if (data.mode === "heatmap") {
    return {
      xAxis: category(node.categories ?? [], xTitle),
      yAxis: { ...category(node.yCategories ?? [], yTitle), nameLocation: "end", nameGap: 8 },
    };
  }
  const names = data.mode === "histogram" ? data.bins.map(({ label }) => label) : data.categories;
  const categories = category(names, xTitle);
  if (node.horizontal) {
    return {
      xAxis: value(yTitle, true, !count),
      yAxis: { ...categories, nameLocation: "end", nameGap: 8 },
    };
  }
  return { xAxis: categories, yAxis: value(yTitle, true, !count) };
}

function makeOptions(node: ChartNode, data: Data, colors: Colors) {
  const palette = colors.series;
  const color = (i: number) => palette[i % palette.length];
  const legend = {
    show: node.legend ?? node.series.length > 1,
    textStyle: { color: colors.caption },
    top: 0,
  };
  const cartesian = {
    animation: false,
    legend,
    tooltip: { trigger: "axis", renderMode: "richText", confine: true },
    grid: {
      left: data.mode === "heatmap" || node.horizontal ? 64 : 44,
      right: 24,
      top: legend.show ? 42 : 28,
      bottom: data.mode === "heatmap" ? 77 : 50,
      containLabel: true,
    },
    ...axisOptions(node, data, colors),
  };
  if (data.mode === "slices") {
    return {
      animation: false,
      legend,
      tooltip: {
        trigger: "item", renderMode: "richText", confine: true,
        valueFormatter: (value: number) => displayValue(value, valueUnit(node)),
      },
      series: [{
        type: "pie",
        radius: node.kind === "ring" ? ["37%", "68%"] : [0, "68%"],
        center: ["50%", "55%"],
        data: data.slices.filter(({ value }) => value !== null),
        label: { color: colors.caption },
        itemStyle: { borderWidth: 0 },
        color: palette,
      }],
    };
  }
  if (data.mode === "heatmap") {
    const cells = data.cells.filter((cell) => cell[2] !== null);
    const values = cells.map((cell) => cell[2] as number);
    const low = Math.min(...values), high = Math.max(...values);
    return {
      ...cartesian,
      tooltip: { trigger: "item", renderMode: "richText", confine: true },
      visualMap: {
        min: values.length ? low : 0,
        max: values.length ? high : 1,
        dimension: 2,
        orient: "horizontal",
        left: "center",
        bottom: 0,
        itemWidth: 9,
        itemHeight: 56,
        textStyle: { color: colors.caption },
        inRange: { color: [colors.grid, color(0)] },
      },
      series: [{
        type: "heatmap",
        name: node.series[0]?.label,
        data: cells,
        label: { show: cells.length <= 20 },
      }],
    };
  }
  if (data.mode === "boxplot") {
    return {
      ...cartesian,
      tooltip: { trigger: "item", renderMode: "richText", confine: true },
      series: [{
        type: "boxplot",
        name: node.series[0]?.label,
        data: data.boxes,
        itemStyle: { borderColor: color(0), color: colors.grid },
      }],
    };
  }
  if (data.mode === "histogram") {
    return {
      ...cartesian,
      series: [{
        type: "bar",
        name: node.y?.label ?? "频数",
        data: data.bins.map(({ count }) => count),
        barWidth: "100%",
        itemStyle: { color: color(0), borderColor: colors.grid, borderWidth: 1 },
      }],
    };
  }
  if (data.mode === "numeric") {
    const scatter = node.kind === "scatter";
    return {
      ...cartesian,
      tooltip: { trigger: scatter ? "item" : "axis", renderMode: "richText", confine: true },
      series: data.points.map((series, index) => ({
        type: scatter ? "scatter" : "line",
        name: series.label,
        data: series.values,
        connectNulls: false,
        symbolSize: scatter ? 8 : 4,
        stack: node.stack ? "total" : undefined,
        itemStyle: { color: color(index) },
        areaStyle: node.kind === "area" ? { opacity: .18 } : undefined,
      })),
    };
  }
  return {
    ...cartesian,
    series: data.series.map((series, index) => {
      const type = series.kind ?? (node.kind === "bar" ? "bar" : "line");
      return {
        type,
        name: series.label,
        data: series.values,
        stack: node.stack ? "total" : undefined,
        connectNulls: false,
        symbol: "circle",
        symbolSize: 4,
        barMaxWidth: 28,
        tooltip: {
          valueFormatter: (value: number) => displayValue(value, valueUnit(node, series.unit)),
        },
        itemStyle: {
          color: color(index),
          borderRadius: type === "bar" ? node.horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] : undefined,
        },
        lineStyle: { color: color(index) },
        areaStyle: node.kind === "area" ? { opacity: .18 } : undefined,
      };
    }),
  };
}

function readChart(node: ChartNode, data: Data) {
  const x = axisTitle(node.x.label, node.x.unit);
  const y = axisTitle(node.y?.label ?? "数值", node.y?.unit ?? valueUnit(node));
  let columns: string[];
  let rows: TableRow[];
  function toCell(value: number | null, point: Point) {
    return { value, point: value === null ? undefined : point };
  }
  if (data.mode === "slices") {
    let chartIndex = -1;
    columns = [x, y];
    rows = data.slices.map(({ name, value }) => {
      if (value !== null) chartIndex++;
      return { labels: [name], values: [toCell(value, { dataIndex: chartIndex })] };
    });
  } else if (data.mode === "heatmap") {
    let chartIndex = -1;
    columns = [x, axisTitle(node.y?.label ?? "行", node.y?.unit), axisTitle(node.series[0].label, valueUnit(node))];
    rows = data.cells.map(([i, j, value]) => {
      if (value !== null) chartIndex++;
      return { labels: [node.categories?.[i] ?? "", node.yCategories?.[j] ?? ""],
        values: [toCell(value, { dataIndex: chartIndex })] };
    });
  } else if (data.mode === "boxplot") {
    columns = [x, ...boxDimensions.map((name) => axisTitle(name, valueUnit(node)))];
    rows = data.boxes.map((box, index) => ({
      labels: [data.categories[index]],
      values: box.map((value, dimension) => toCell(value, { dataIndex: index, dimension })),
    }));
  } else if (data.mode === "histogram") {
    columns = [x, axisTitle(node.y?.label ?? "频数", node.y?.unit)];
    rows = data.bins.map(({ label, count }, index) => ({
      labels: [label], values: [toCell(count, { dataIndex: index })],
    }));
  } else if (data.mode === "numeric") {
    columns = ["系列", x, y];
    rows = data.points.flatMap((series, i) => series.values.map(([valueX, value], index) => ({
      labels: [series.label, chartNumber(valueX)],
      values: [toCell(value, { seriesIndex: i, dataIndex: index })],
    })));
  } else {
    columns = [x, ...data.series.map((series) => axisTitle(series.label, valueUnit(node, series.unit)))];
    rows = data.categories.map((category, index) => ({
      labels: [category],
      values: data.series.map((series, i) => toCell(series.values[index] ?? null, { dataIndex: index, seriesIndex: i })),
    }));
  }
  return { columns, rows };
}

function describeChoice(node: ChartNode, data: Data, clicked: Point): Choice | null {
  const index = clicked.dataIndex;
  const seriesIndex = clicked.seriesIndex ?? 0;
  if (index === undefined) return null;
  if (data.mode === "slices") {
    const entry = data.slices.filter(({ value }) => value !== null)[index];
    return entry ? { label: `${entry.name} · ${displayValue(entry.value, valueUnit(node))}` } : null;
  }
  if (data.mode === "boxplot") {
    const box = data.boxes[index];
    const dimension = clicked.dimension ?? 2;
    return box ? {
      label: `${data.categories[index]} · ${boxDimensions[dimension]} ${displayValue(box[dimension], valueUnit(node))}`,
    } : null;
  }
  if (data.mode === "histogram") {
    const entry = data.bins[index];
    return entry ? { label: `${entry.label} · ${entry.count} 项` } : null;
  }
  if (data.mode === "heatmap") {
    const entry = data.cells.filter((cell) => cell[2] !== null)[index];
    return entry ? { label: `${node.categories?.[entry[0]]} · ${node.yCategories?.[entry[1]]} · ${displayValue(entry[2], valueUnit(node))}` } : null;
  }
  if (data.mode === "numeric") {
    const series = data.points[seriesIndex];
    const point = series?.values[index];
    return point && point[1] !== null ? {
      label: `${series.label} · (${displayValue(point[0], node.x.unit)}, ${displayValue(point[1], valueUnit(node, series.unit))})`,
      series: `${series.label} · 共 ${series.values.length} 项`,
    } : null;
  }
  const series = data.series[seriesIndex];
  return series && series.values[index] != null ? {
    label: `${series.label} · ${data.categories[index]} · ${displayValue(series.values[index], valueUnit(node, series.unit))}`,
    series: `${series.label} · 共 ${data.categories.length} 项`,
  } : null;
}

export function PanelChartNode({ node, path }: { node: ChartNode; path: string }) {
  const { scope } = usePanel();
  const { selection, select } = useSelection();
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<EChartsType | null>(null);
  const data = useMemo(() => buildChartData(node, scope), [node, scope]);
  const colors = useChartColors();
  const options = useMemo(() => makeOptions(node, data, colors), [node, data, colors.caption, colors.grid, colors.line]);

  function selectPoint(point: Point) {
    if (!node.select) return;
    const choice = describeChoice(node, data, point);
    if (choice) select({ path, label: (node.select === "series" && choice.series) || choice.label });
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
    instance.current?.setOption(options, { notMerge: true });
  }, [options]);

  const readout = useMemo(() => readChart(node, data), [data, node]);

  return (
    <figure className="panel-chart" aria-label={node.title ?? labels[node.kind]}>
      {node.title && <figcaption>{node.title}</figcaption>}
      <div ref={container} className="plot" role="img"
        aria-label={`${node.title ?? axisTitle(node.x.label, node.x.unit)}（${labels[node.kind]}）`} />
      {data.truncated && <p className="panel-note">数据点过多，只显示前 120 项。</p>}
      {selection?.path === path && <output className="panel-selection">已选：{selection.label}</output>}
      <details className="panel-readout">
        <summary>数据</summary>
        <div className="table-scroll">
          <table aria-label="图表数据">
            <thead>
              <tr>{readout.columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr>
            </thead>
            <tbody>
              {readout.rows.map(({ labels, values }, index) => (
                <tr key={index}>
                  {labels.map((label, column) => <td key={column} data-numeric={data.mode === "numeric" && column === 1}>{label}</td>)}
                  {values.map(({ value, point }, column) => {
                    const cell = chartNumber(value);
                    return <td key={labels.length + column} data-numeric>
                      {node.select && point
                        ? <button className="quiet chart-data-point" type="button"
                          aria-label={`选择 ${labels.join(" · ")} · ${readout.columns[labels.length + column]} ${cell}`}
                          onClick={() => selectPoint(point)}>{cell}</button>
                        : cell}
                    </td>;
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
