import { chartColorPicker } from "../design-system/charts/chartAppearance";
import type { ChartColors } from "../design-system/charts/theme";
import { buildChartData, type ChartNode } from "./chartData";

export const labels: Record<ChartNode["kind"], string> = {
  line: "折线图", bar: "柱状图", area: "面积图", scatter: "散点图",
  mixed: "柱线组合图", histogram: "直方图", heatmap: "热力图", pie: "饼图", ring: "环形图", boxplot: "箱线图",
  funnel: "漏斗图", waterfall: "瀑布图", sankey: "桑基图", relation: "关系网络图", treemap: "矩形树图",
};

export type Data = ReturnType<typeof buildChartData>;
export type Point = {
  dataIndex?: number;
  seriesIndex?: number;
  dimension?: number;
  dataType?: string;
  data?: unknown;
  key?: string;
};
export const boxDimensions = ["下须", "第一四分位", "中位数", "第三四分位", "上须"];

export function axisTitle(label: string, unit?: string) {
  return unit && !label.endsWith(`（${unit}）`) && !label.endsWith(`(${unit})`) ? `${label}（${unit}）` : label;
}

export function chartNumber(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "—";
}

export function displayValue(value: number | null | undefined, unit?: string) {
  const text = chartNumber(value);
  return unit && text !== "—" ? `${text} ${unit}` : text;
}

export function valueUnit(node: ChartNode, unit?: string) {
  if (node.kind === "histogram") return node.y?.unit;
  return unit || (node.kind === "heatmap" ? undefined : node.y?.unit)
    || node.series.find((series) => !!series.unit)?.unit;
}

export function axisNames(node: ChartNode) {
  return {
    x: axisTitle(node.x.label, node.x.unit),
    y: axisTitle(node.y?.label ?? (node.kind === "histogram" ? "频数" : "数值"),
      node.kind === "heatmap" ? node.y?.unit : node.y?.unit ?? valueUnit(node)),
  };
}

export function hasCartesianFooter(node: ChartNode) {
  return node.kind === "line" || node.kind === "area" || node.kind === "scatter"
    || node.kind === "mixed" || node.kind === "histogram"
    || node.kind === "boxplot" || node.kind === "waterfall";
}
export function legendBelowPlot(node: ChartNode) {
  return node.kind === "line" || node.kind === "area" || node.kind === "mixed" || node.kind === "scatter";
}

export const SMALL_MATRIX_CELLS = 36;
export const heatKey = (column: number, row: number) => `${column}:${row}`;

export function heatScale(cells: Data["cells"]) {
  const values = cells.flatMap(([, , value]) => value === null ? [] : [value]);
  return values.length ? [Math.min(...values), Math.max(...values)] as const : null;
}

export function chartOptionStyle(node: ChartNode, colors: ChartColors) {
  const style = node.appearance;
  const palette = colors.series;
  const color = chartColorPicker(style, colors, palette);
  const labelShown = (key?: string, series?: string, automatic = false) =>
    style?.labels === "all" || (style?.labels === "focus" ? !!style.highlight
      && (style.highlight === key || style.highlight === series) : style?.labels !== "none" && automatic);
  return { style, palette, color, labelShown };
}
