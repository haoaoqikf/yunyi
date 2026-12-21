import { writeClipboard } from "../clipboard";
/** 声明式统计图：仅由验证后的数据生成 ECharts 配置。 */

import { Tabs, TabsContent, TabsList, TabsTrigger } from "../design-system/components/Tabs";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { color as chartColor, format, use } from "echarts/core";
import { BarChart, BoxplotChart, GraphChart, HeatmapChart, LineChart, PieChart, SankeyChart, ScatterChart, TreemapChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, MarkPointComponent, TooltipComponent } from "echarts/components";
import { LabelLayout } from "echarts/features";
import { barOptions } from "../design-system/charts/barOptions";
import { hasLongBarLabels } from "../design-system/charts/horizontalBarLabels";
import { chartColorPicker, chartHeatPalette, mixChartColor } from "../design-system/charts/chartAppearance";
import { ChartView } from "../design-system/charts/ChartView";
import { TrendComparison } from "../design-system/charts/TrendComparison";
import { CommonChart } from "../design-system/charts/CommonChart";
import AnnualTrendChart from "../design-system/charts/AnnualTrendChart";
import { CircularComposition, CircularLegend, circularDiameter, PiePlot, RingFocus, ringFocus } from "../design-system/charts/CircularChart";
import { commonChartData, distinctLabels } from "./commonChartData";
import { comparisonFrom } from "./trendComparison";
import { chartText, chartTooltip, inkOnChartFill, useChartColors, type ChartColors } from "../design-system/charts/theme";
import { Button } from "../design-system/components/Button";
import { buildChartData, type ChartNode } from "./chartData";
import { FigureActions, FigureAnnotationContext, FigureInsight, FigureTitleContext, FigurePreviewContext, SharedFigureLegendContext, SharedFigureScaleContext, SharedFigureSeriesContext } from "./figureActions";
import { useChartReadout, usePanel } from "./runtime";
import { useSelection } from "./selection";
import { canonicalYear, SharedPeriodContext } from "./sharedPeriod";

use([
  LineChart, BarChart, BoxplotChart, HeatmapChart, PieChart,
  SankeyChart, ScatterChart, GraphChart, TreemapChart,
  GridComponent, LegendComponent, MarkLineComponent, MarkPointComponent, TooltipComponent, LabelLayout,
]);

const labels: Record<ChartNode["kind"], string> = {
  line: "折线图", bar: "柱状图", area: "面积图", scatter: "散点图",
  mixed: "柱线组合图", histogram: "直方图", heatmap: "热力图", pie: "饼图", ring: "环形图", boxplot: "箱线图",
  funnel: "漏斗图", waterfall: "瀑布图", sankey: "桑基图", relation: "关系网络图", treemap: "矩形树图",
};

type Data = ReturnType<typeof buildChartData>;
type Point = {
  dataIndex?: number;
  seriesIndex?: number;
  dimension?: number;
  dataType?: string;
  data?: unknown;
  key?: string;
};
const boxDimensions = ["下须", "第一四分位", "中位数", "第三四分位", "上须"];
type Choice = { label: string; series?: string };
function pointKey(point: Point) {
  const data = point.data;
  const id = point.key ?? (data && typeof data === "object" && "id" in data && typeof data.id === "string" ? data.id : undefined);
  return id ? JSON.stringify([id])
    : JSON.stringify([point.dataIndex, point.seriesIndex ?? 0, point.dimension, point.dataType === "node" ? "node" : undefined]);
}
type TableRow = { labels: string[]; values: { value: number | null; point?: Point }[] };

function axisTitle(label: string, unit?: string) {
  return unit && !label.endsWith(`（${unit}）`) && !label.endsWith(`(${unit})`) ? `${label}（${unit}）` : label;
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

function axisNames(node: ChartNode) {
  return {
    x: axisTitle(node.x.label, node.x.unit),
    y: axisTitle(node.y?.label ?? (node.kind === "histogram" ? "频数" : "数值"),
      node.kind === "heatmap" ? node.y?.unit : node.y?.unit ?? valueUnit(node)),
  };
}

function hasCartesianFooter(node: ChartNode) {
  return node.kind === "line" || node.kind === "area" || node.kind === "scatter"
    || node.kind === "mixed" || node.kind === "histogram"
    || node.kind === "boxplot" || node.kind === "waterfall";
}
function legendBelowPlot(node: ChartNode) {
  return node.kind === "line" || node.kind === "area" || node.kind === "mixed" || node.kind === "scatter";
}

function axisOptions(node: ChartNode, data: Data, colors: ChartColors, scale?: import("../answerComposition").FigureScale) {
  const type = chartText(colors);
  const axisLabel = { ...type, hideOverlap: true, margin: 8 };
  const title = { nameTextStyle: type, axisTick: { show: false } };
  const { x: xTitle } = axisNames(node);
  const category = (labels: string[], name: string) => ({
    type: "category", data: labels, name, nameLocation: "middle", nameGap: hasCartesianFooter(node) ? 30 : 26,
    axisLabel, axisLine: { lineStyle: { color: colors.grid } }, ...title,
  });
  const value = (name: string, showGrid: boolean, scale: boolean) => ({
    type: "value", name, scale, splitNumber: 4, axisLine: { show: false }, axisLabel: { ...axisLabel, formatter: chartNumber }, ...title,
    splitLine: { show: showGrid && node.appearance?.grid !== false, lineStyle: { color: colors.grid } },
  });
  const count = node.kind === "mixed" || node.kind === "histogram" || node.kind === "waterfall";
  if (data.mode === "numeric") {
    return { xAxis: { ...value(xTitle, false, true), nameLocation: "middle", nameGap: 30 }, yAxis: value("", true, true) };
  }
  if (data.mode === "heatmap") {
    return {
      xAxis: category(node.categories ?? [], xTitle),
      yAxis: { ...category(node.yCategories ?? [], ""), inverse: true },
    };
  }
  const names = data.mode === "histogram" ? data.bins.map(({ label }) => label) : data.categories;
  const categories = category(names, xTitle);
  const verticalValue = { ...value("", true, !count), ...scale };
  // 柱线共用轴，图例和横轴会占掉短画布的一部分：优先保留真实量程，减少中间刻度。
  const yAxis = node.kind === "mixed" ? {
    ...verticalValue, splitNumber: 3,
    axisLabel: { ...verticalValue.axisLabel, showMinLabel: true, showMaxLabel: true },
  } : verticalValue;
  return { xAxis: categories, yAxis };
}

const SMALL_MATRIX_CELLS = 36;
const heatKey = (column: number, row: number) => `${column}:${row}`;

function heatScale(cells: Data["cells"]) {
  const values = cells.flatMap(([, , value]) => value === null ? [] : [value]);
  return values.length ? [Math.min(...values), Math.max(...values)] as const : null;
}

function HeatScale({ node, data, colors }: { node: ChartNode; data: Data; colors: ChartColors }) {
  const range = heatScale(data.cells);
  const unit = valueUnit(node);
  const columns = node.categories?.length ?? 0, rows = node.yCategories?.length ?? 0;
  const sparse = data.cells.filter(([, , value]) => value !== null).length < columns * rows;
  const swatches = chartHeatPalette(node.appearance, colors);
  const center = range && range[0] !== range[1] && node.appearance?.colorScale === "diverging"
    ? Math.max(range[0], Math.min(range[1], node.appearance.center ?? 0)) : undefined;
  const stops = center !== undefined && range
    ? `${center === range[0] ? swatches[1] : swatches[0]},${swatches[1]} ${(center-range[0])/(range[1]-range[0])*100}%,${center === range[1] ? swatches[1] : swatches[2]}`
    : swatches.join(",");
  return (
    <div className="panel-heat-key" role="group" aria-label="热力图图例">
      {range && (range[0] === range[1] ? (
        <span className="panel-heat-range">已报值：{displayValue(range[0], unit)}</span>
      ) : (
        <span className="panel-heat-range">
          <span>{displayValue(range[0], unit)}</span>
          <i aria-hidden="true" style={{background:`linear-gradient(to right,${stops})`}} />
          <span>{displayValue(range[1], unit)}</span>
        </span>
      ))}
      {center !== undefined && <span>中心 {displayValue(center, unit)}</span>}
      {sparse && <span className="panel-heat-missing">{columns * rows <= SMALL_MATRIX_CELLS ? "— 无数据" : "空白：无数据"}</span>}
    </div>
  );
}

function makeOptions(node: ChartNode, data: Data, colors: ChartColors, hiddenSlices: ReadonlySet<string>, scale?: import("../answerComposition").FigureScale) {
  const style = node.appearance;
  const palette = colors.series;
  const color = chartColorPicker(style, colors, palette);
  const sliceColor = chartColorPicker(style, colors, colors.circular);
  const labelShown = (key?: string, series?: string, automatic = false) =>
    style?.labels === "all" || (style?.labels === "focus" ? !!style.highlight
      && (style.highlight === key || style.highlight === series) : style?.labels !== "none" && automatic);
  const pointStyles = (style?.labels && style.labels !== "auto")
    || style?.colorBy === "category" || Boolean(style?.highlight);
  const markLabel = (key?: string, series?: string) => ({ show: labelShown(key, series),
    ...chartText(colors, colors.ink), distance: 5, position: "top" });
  const pointShape = style?.pointShape === "square" ? "rect" : style?.pointShape ?? "circle";
  const opacity = style?.fill === "solid" ? .42 : style?.fill === "medium" ? .28 : style?.fill === "light" ? .09
    : colors.forcedColors ? .14 : .23;
  const mixedFill = (index: number, key: string) => {
    const swatch = color(index,key);
    if (style?.fill === "solid") return swatch;
    if (style?.fill === "light" || style?.fill === "medium" || style?.fill === "satin"
       || style?.palette || style?.color || style?.colors || style?.colorBy) {
      return mixChartColor(swatch,colors.surface,style.fill === "light" ? .36 : style.fill === "medium" ? .69 : .52);
    }
    return colors.mixedBar[index % palette.length];
  };
  // Histogram bins share exact boundaries. Lighten only the fill, keeping
  // adjacent bins visually distinct without widening, moving or rounding them.
  const histogramFill = (swatch: string) => ({
    type: "linear" as const, x: 0, y: 0, x2: 0, y2: 1,
    colorStops: [{ offset: 0, color: mixChartColor(swatch, colors.surface, .64) },
      { offset: 1, color: mixChartColor(swatch, colors.surface, .35) }],
  });
  const scatterRim = colors.forcedColors ? {} : { borderColor: colors.surface, borderWidth: 1 };
  const legend = {
    show: style?.legend ?? node.legend ?? node.series.length > 1,
    textStyle: chartText(colors),
    itemHeight: 7,
    itemWidth: 14,
    itemGap: 16,
    top: 0,
  };
  const tooltip = chartTooltip(colors);
  const lineChart = node.kind === "line" || node.kind === "area";
  // Keep comparable plots on the same top baseline whether or not a legend is present.
  const legendBelow = legendBelowPlot(node);
  const endLabels = node.kind === "line" && node.series.length === 2 && !node.stack && style?.labels !== "none";
  const lineColor = (index: number) => node.kind === "mixed" && node.series.length === 2 && !style?.palette && !style?.color && !style?.colors && !style?.colorBy
    ? colors.ink : color(index, node.series[index]?.label);
  const lineMark = (index: number) => ({
    lineStyle: { color: lineColor(index), width: style?.highlight === node.series[index]?.label ? 3.25 : node.kind === "mixed" ? 2.7 : 2.25,
      type: style?.lineStyle ?? (["solid", "dashed", "dotted"] as const)[index % 3] },
    endLabel: endLabels ? {
      show: true, formatter: "{a}", color: colors.ink, width: 60, overflow: "truncate" as const,
      fontFamily: colors.fontFamily, fontSize: 12,
    } : undefined,
    labelLayout: endLabels ? { moveOverlap: "shiftY" as const, hideOverlap: true } : undefined,
  });
  const cartesian = {
    animation: false,
    legend: legendBelow ? { ...legend, top: undefined, bottom: 0, left: lineChart ? 0 : "center",
      type: "scroll" as const, pageTextStyle: legend.textStyle } : legend,
    tooltip: { trigger: "axis", ...tooltip },
    grid: {
      left: data.mode === "heatmap" || node.horizontal ? 32 : 12,
      right: endLabels ? 74 : 10,
      top: legend.show && !legendBelow ? 40
        : style?.labels === "all" || style?.labels === "focus" ? colors.lineHeight + 8 : 12,
      bottom: legendBelow && legend.show ? 58 : 36,
      containLabel: true,
    },
    ...axisOptions(node, data, colors, scale),
  };
  if ((node.kind === "ring" || node.kind === "pie") && data.mode === "slices") {
    const entries = data.slices.filter(({ value }) => value !== null);
    const names = distinctLabels(entries.map(({ name }) => name));
    const unit = valueUnit(node);
    return {
      animation: false,
      color: colors.circular,
      tooltip: { trigger: "item", ...tooltip, renderMode: "html",
        formatter: ({ dataIndex }: { dataIndex: number }) => {
          const entry = entries[dataIndex];
          return entry ? `${format.encodeHTML(entry.name)} · ${format.encodeHTML(displayValue(entry.value, unit))}` : "";
        } },
      series: [{
        type: "pie", radius: [node.kind === "pie" ? "0%" : style?.ringSize === "small" ? "37%" : style?.ringSize === "large" ? "66%" : "52%", `${circularDiameter * 100}%`],
        stillShowZeroSum: false, showEmptyCircle: false, label: { show: false },
        itemStyle: { borderColor: colors.canvas, borderWidth: node.kind === "pie" ? 2 : 1 },
        emphasis: { scale: false },
        data: entries.map(({ value }, index) => ({
          name: names[index],
          value: hiddenSlices.has(names[index]) ? 0 : value,
          itemStyle: { color: sliceColor(index, entries[index]?.name),
            ...(style?.highlight === entries[index]?.name ? { borderColor:colors.ink, borderWidth:2 } : {}) },
          label: { show: labelShown(entries[index]?.name), ...chartText(colors, colors.ink), formatter: "{b}: {c}" },
        })),
      }],
    };
  }
  if (data.mode === "flow") {
    const maximum = Math.max(1, ...data.flow.map(({ value }) => value));
    const sankey = node.kind === "sankey";
    const names = node.graphNodes ?? [];
    const vertices = names.map((name, i) => {
      // Circular layout, with equal-size nodes, starts half a sector after 3 o'clock.
      // Put each horizontal label on the outside so it does not sit on inward edges.
      const angle = (i + .5) * (2 * Math.PI / names.length);
      const x = Math.cos(angle), y = Math.sin(angle);
      const position = Math.abs(y) >= Math.abs(x) - 1e-8
        ? (y < 0 ? "top" : "bottom")
        : (x < 0 ? "left" : "right");
      return {
        name, itemStyle: { color: color(i, name),
          ...(!sankey ? {borderColor: colors.forcedColors ? colors.ink : colors.surface, borderWidth: 1.5} : {}),
          ...(style?.highlight === name ? { borderColor: colors.ink, borderWidth:2 } : {}) },
        // 保留长标签省略的上限，不给短名称也画一条很宽的底板。
        label: sankey ? { show:labelShown(name, undefined, true), width: Math.min(70, 10 + Math.ceil(
          format.getTextRect(name, `12px ${colors.fontFamily}`).width)) } : { position, show:labelShown(name, undefined, true) },
      };
    });
    const pathLabel = {
      ...chartText(colors, colors.ink),
      fontSize: 12,
      backgroundColor: colors.surface,
      padding: [2, 5],
      borderRadius: 5,
      width: 70,
      overflow: "truncate" as const,
    };
    const nodeColors = new Map(vertices.map(entry => [entry.name, entry.itemStyle.color]));
    const endpointInk = (name: string) => nodeColors.get(name) ?? colors.line;
    const tint = (name: string) =>
      chartColor.modifyAlpha(endpointInk(name), .36) ?? colors.surface;
    const links = data.flow.map((item) => ({
      ...item,
      lineStyle: sankey ? colors.forcedColors ? {color: colors.surface} : {
        // Keep the band quiet, but draw an independent boundary where bands cross.
        color: {
          type: "linear" as const, x: 0, y: 0, x2: 1, y2: 0,
          colorStops: [{ offset: 0, color: tint(item.source) },
            { offset: .48, color: chartColor.modifyAlpha(
              mixChartColor(endpointInk(item.source), endpointInk(item.target), .52), .29) ?? colors.surface },
            { offset: 1, color: tint(item.target) }],
        },
      } : { width: 1 + 3 * item.value / maximum },
    }));
    return {
      animation: false,
      tooltip: { trigger: "item", ...tooltip },
      series: [sankey ? {
        type: "sankey",
        name: node.series[0]?.label,
        data: vertices,
        links,
        left: 18,
        right: 80,
        top: 14,
        bottom: 14,
        nodeGap: 11,
        nodeWidth: 14,
        label: pathLabel,
        lineStyle: { opacity: 1, borderColor: colors.caption, borderWidth: 1.5, borderJoin: "round" },
        emphasis: { focus: "adjacency", lineStyle: { borderColor: colors.ink, borderWidth: 2 } },
      } : {
        type: "graph",
        name: node.series[0]?.label,
        layout: "circular",
        data: vertices,
        links,
        // Account for both the symbol and the maximum external label width.
        left: 88,
        right: 88,
        top: 30,
        bottom: 30,
        symbolSize: 18,
        label: { ...chartText(colors, colors.ink), show: true, position: "bottom", distance: 6,
          fontSize: 12, width: 70, overflow: "truncate",
          textBorderColor: colors.surface, textBorderWidth: 3 },
        edgeSymbol: ["none", "arrow"],
        edgeSymbolSize: 11,
        // Direction is data, not grid decoration. Keep edges neutral but readable.
        lineStyle: { color: colors.caption, opacity: .86, curveness: .18 },
        emphasis: { focus: "adjacency", lineStyle: { color: colors.ink, opacity: 1 } },
      }],
    };
  }
  if (data.mode === "tree") {
    function colorTree(nodes: Data["tree"], family?: number, familyLabel?: string): unknown[] {
      return nodes.map((node, index) => {
        const branch = family ?? index;
        const hues = colors.treeSwatches[branch % colors.treeSwatches.length]!;
        if (node.children?.length) return { ...node, children: colorTree(node.children, branch, node.name) };
        const fill = style?.palette || style?.color || style?.colors || style?.colorBy
          ? color(branch, style?.colors && Object.hasOwn(style.colors,node.name) ? node.name : familyLabel ?? node.name)
          : hues[(family === undefined ? 0 : index) % hues.length]!;
        return { ...node, itemStyle: { color: fill,
          ...(style?.highlight === node.name ? {borderWidth:3,borderColor:colors.ink} : {}) },
          label: { show:labelShown(node.name, familyLabel, true),color:inkOnChartFill(fill) } };
      });
    }
    return {
      animation: false,
      tooltip: { trigger: "item", ...tooltip,
        valueFormatter: (value: number) => displayValue(value, valueUnit(node)) },
      series: [{
        type: "treemap",
        data: colorTree(data.tree),
        color: palette,
        left: 0,
        right: 0,
        top: 4,
        bottom: 4,
        roam: false,
        nodeClick: false,
        breadcrumb: { show: false },
        upperLabel: { ...chartText(colors, inkOnChartFill(colors.grid)), show: style?.labels !== "none", height: 22, fontSize: 12,
          fontWeight: 600, lineHeight: 16, padding: [0, 4] },
        label: { ...chartText(colors), fontSize: 12, overflow: "truncate" },
        itemStyle: { borderColor: colors.grid, borderWidth: 2, gapWidth: 2 },
      }],
    };
  }
  if (data.mode === "funnel") {
    const stages = data.slices;
    const maximum = Math.max(0, ...stages.map(({ value }) => value ?? 0));
    const widths = stages.map(({ value }) => maximum > 0 ? (value ?? 0) / maximum : 0);
    const ids = stages.map((_, index) => String(index));
    const unit = valueUnit(node);
    const labels = {
      type: "category", data: ids, inverse: true,
      axisLine: { show: false }, axisTick: { show: false }, axisPointer: { show: false },
    };
    return {
      animation: false,
      grid: { left: "29%", right: "25%", top: 8, bottom: 8 },
      xAxis: { type: "value", min: 0, max: 1, show: false },
      yAxis: [{
        ...labels, position: "left",
        axisLabel: { ...chartText(colors), interval: 0, width: 70, overflow: "truncate",
          formatter: (id: string) => labelShown(stages[Number(id)]?.name, undefined, true) ? stages[Number(id)]?.name ?? "" : "" },
      }, {
        ...labels, position: "right",
        axisLabel: { ...chartText(colors, colors.ink), interval: 0, width: 65, overflow: "truncate",
          formatter: (id: string) => labelShown(stages[Number(id)]?.name, undefined, true) ? displayValue(stages[Number(id)]?.value, unit) : "" },
      }],
      tooltip: { trigger: "item", ...tooltip, renderMode: "html", formatter: ({ dataIndex }: { dataIndex: number }) => {
        const stage = stages[dataIndex];
        return stage ? `${format.encodeHTML(stage.name)} · ${format.encodeHTML(displayValue(stage.value, unit))}` : "";
      } },
      series: [{
        // An invisible offset centers each independent band on the same zero-based scale.
        type: "bar", stack: "stage", silent: true, tooltip: { show: false },
        data: widths.map((value) => (1 - value) / 2),
        itemStyle: { color: "transparent" }, emphasis: { disabled: true },
      }, {
        type: "bar", stack: "stage", barMaxWidth: 28,
        data: widths.map((value, index) => {
          const custom = style?.colorBy || style?.color || style?.colors || style?.palette;
          const fill = custom ? color(style.colorBy === "category" ? index : 0, stages[index]?.name) : colors.stages[2];
          const satin = !custom && !colors.forcedColors ? {
            type: "linear" as const, x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [{offset: 0, color: mixChartColor(fill, colors.surface, .68)}, {offset: 1, color: fill}],
          } : fill;
          return {value, itemStyle: { color: satin,
            borderColor: style?.highlight === stages[index]?.name ? colors.ink : colors.stageOutline,
            borderWidth: value > 0 ? style?.highlight === stages[index]?.name ? 2 : 1 : 0, borderRadius: 5 }};
        }),
      }],
    };
  }
  if (data.mode === "waterfall") {
    // 同一柱位的正负方向独立堆叠；跨零时拆成两段，不把下跌误画为绝对柱。
    const split = data.waterfall.map(({ from, total, change }, index) => {
      const low = Math.min(from, total), high = Math.max(from, total);
      return { pos: Math.max(low, 0), neg: Math.min(high, 0),
        up: Math.max(0, high) - Math.max(0, low),
        down: Math.min(low, 0) - Math.min(high, 0),
        color: style?.colorBy || style?.palette || style?.color || style?.colors || colors.forcedColors
          ? color(change >= 0 ? 0 : 1, data.categories[index])
          : index === 0 ? colors.caption : change < 0 ? colors.change.loss : colors.change.gain };
    });
    const unit = valueUnit(node);
    const signed = (value: number) => `${value > 0 ? "+" : ""}${chartNumber(value)}`;
    return {
      ...cartesian,
      grid: { ...cartesian.grid, top: 30 },
      legend: { show: false },
      tooltip: {
        trigger: "item", ...tooltip,
        formatter: ({ dataIndex }: { dataIndex: number }) => {
          const step = data.waterfall[dataIndex];
          if (!step) return "";
          const value = dataIndex === 0 ? displayValue(step.total, unit)
            : `${signed(step.change)}${unit ? " " + unit : ""}`;
          return `${dataIndex === 0 ? "起点" : "变化"}：${value}    累计：${displayValue(step.total, unit)}`;
        },
      },
      series: [...(["pos", "neg", "up", "down"] as const).map((part, i) => ({
        type: "bar", stack: "waterfall", stackStrategy: "samesign", silent: i < 2,
        tooltip: { show: i >= 2 }, barMaxWidth: 32,
        data: split.map((item) => ({ value: item[part], itemStyle: {
          color: i < 2 ? "transparent" : item.color,
          ...(!colors.forcedColors && i === 2 && item.pos > 0 ? {borderRadius:[3,3,0,0]} : {}),
          ...(!colors.forcedColors && i === 3 && item.neg < 0 ? {borderRadius:[0,0,3,3]} : {}),
        } })),
        markLine: i === 2 ? { silent: true, symbol: "none", animation: false, tooltip: {show:false},
          // The dashed connector carries the running total, not a background grid.
          label: {show:false}, lineStyle: {color:colors.caption, opacity:.86, type:"dashed", width:2},
          data: data.waterfall.slice(0,-1).map((step,index) => [
            {coord:[index,step.total]}, {coord:[index+1,step.total]},
          ]),
        } : undefined,
      })), {
        // 每个阶段只标一次，包括跨零的两段柱和没有柱宽的零变化；首柱是起点。
        type: "scatter", name: "变化量", silent: true, tooltip: { show: false },
        symbolSize: 0, emphasis: { disabled: true },
        data: data.waterfall.map(({ from, total }, index) => [index, Math.max(from, total)]),
        label: { ...chartText(colors, colors.ink), show: style?.labels !== "none", position: "top", distance: 4,
          formatter: ({ dataIndex }: { dataIndex: number }) => {
            const step = data.waterfall[dataIndex];
            return !step || !labelShown(data.categories[dataIndex], undefined, true) ? "" : dataIndex === 0 ? chartNumber(step.total) : signed(step.change);
          } },
        labelLayout: { hideOverlap: true },
      }],
    };
  }
  if (data.mode === "heatmap") {
    const cells = data.cells.filter((cell) => cell[2] !== null);
    const range = heatScale(data.cells);
    const swatches = chartHeatPalette(node.appearance, colors);
    const center = range ? Math.max(range[0],Math.min(range[1],style?.center ?? 0)) : 0;
    const coloredCells = cells.map((cell) => {
      const value = cell[2]!;
      const weight = !range || range[0] === range[1] ? 1 : swatches.length === 3
        ? value === center ? .5 : value < center ? .5 * (value - range[0]) / (center-range[0])
          : .5 + .5 * (value-center) / (range[1]-center)
        : (value - range[0]) / (range[1] - range[0]);
      const fill = !style?.color && !style?.palette && !style?.colorScale && range?.[0] === range?.[1]
        ? colors.stages[2] : chartColor.lerp(weight, swatches);
      const label = { show:labelShown(node.categories?.[cell[0]], node.yCategories?.[cell[1]], cells.length <= 20),
        color: inkOnChartFill(fill), textBorderWidth: 0 };
      return { value: cell, itemStyle: { color: fill, borderColor: colors.surface, borderWidth: 1 }, label,
        // Keep the same readable foreground/background when the tooltip appears.
        emphasis: { itemStyle: { color: fill, borderColor: colors.ink, borderWidth: 1.5 }, label } };
    });
    const columns = node.categories ?? [], rows = node.yCategories ?? [];
    // 稀疏小图用独立的无值标记，完全不参与数值颜色、悬停与选中。
    const present = new Set(cells.map(([column, row]) => heatKey(column, row)));
    const missing = columns.length * rows.length <= SMALL_MATRIX_CELLS
      ? rows.flatMap((_, row) => columns.flatMap((_, column) => present.has(heatKey(column, row)) ? [] : [[column, row]]))
      : [];
    return {
      ...cartesian,
      tooltip: { trigger: "item", ...tooltip,
        formatter: ({ dataIndex }: { dataIndex: number }) => {
          const item = cells[dataIndex];
          return item ? `${columns[item[0]]} · ${rows[item[1]]}\n${displayValue(item[2], valueUnit(node))}` : "";
        } },
      series: [{
        type: "heatmap",
        name: node.series[0]?.label,
        data: coloredCells,
        label: { ...chartText(colors), show: style?.labels === "all" || cells.length <= 20 },
      }, ...(missing.length ? [{
        type: "scatter",
        data: missing,
        silent: true,
        symbolSize: 1,
        itemStyle: { opacity: 0 },
        label: { show: true, position: "inside", formatter: "—", color: colors.caption, opacity: 1 },
        tooltip: { show: false },
        emphasis: { disabled: true },
      }] : [])],
    };
  }
  if (data.mode === "boxplot") {
    const unit = valueUnit(node);
    const swatch = color(0, node.series[0]?.label);
    return {
      ...cartesian,
      tooltip: { trigger: "item", ...tooltip, renderMode: "html",
        formatter: ({ dataIndex }: { dataIndex: number }) => {
          const box = data.boxes[dataIndex];
          if (!box) return "";
          const at = (i: number) => format.encodeHTML(displayValue(box[i], unit));
          return [
            `<strong>${format.encodeHTML(data.categories[dataIndex] ?? "")}</strong>`,
            `中位数 ${at(2)}`,
            `中间 50%：${at(1)} – ${at(3)}`,
            `下须 ${at(0)} · 上须 ${at(4)}`,
          ].join("<br />");
        } },
      series: [{
        type: "boxplot",
        name: node.series[0]?.label,
        data: data.boxes,
        // Keep the median legible on the tinted box, including between device pixels.
        itemStyle: { borderColor: swatch, borderWidth: 2, color: colors.forcedColors
          ? colors.surface : mixChartColor(swatch, colors.surface, .24) },
        emphasis: { itemStyle: { color: colors.forcedColors ? colors.surface
          : mixChartColor(swatch, colors.surface, .39), borderColor: swatch, borderWidth: 2.35 } },
      }],
    };
  }
  if (data.mode === "histogram") {
    const swatch = color(0, node.series[0]?.label);
    const first = data.bins[0]?.left;
    const boundaries = first === undefined ? [] : [first, ...data.bins.map(({ right }) => right!)];
    // Bars still use their full interval labels for tooltips and selection. Show each shared
    // boundary once, at the edge of its bars, rather than repeating it in two adjacent labels.
    const edges = boundaries.length > 1 && !node.horizontal ? {
      grid: { ...cartesian.grid,
        left: Math.max(cartesian.grid.left, Math.ceil(
          format.getTextRect(first!, `12px ${colors.fontFamily}`).width / 2) + 4),
        right: Math.max(cartesian.grid.right, Math.ceil(
          format.getTextRect(boundaries.at(-1)!, `12px ${colors.fontFamily}`).width / 2) + 4) },
      xAxis: [{
        ...cartesian.xAxis, name: "", axisLabel: { show: false }, axisLine: { show: false },
      }, {
        ...cartesian.xAxis, position: "bottom", data: boundaries, boundaryGap: false,
        axisPointer: { show: false }, axisTick: { show: true, length: 4, lineStyle: { color: colors.grid } },
        axisLabel: { ...chartText(colors), margin: 8, hideOverlap: true, showMinLabel: true, showMaxLabel: true },
      }],
    } : {};
    return {
      ...cartesian,
      ...edges,
      series: [{
        type: "bar",
        name: node.y?.label ?? "频数",
        data: data.bins.map(({ count }) => count),
        barWidth: "100%",
        itemStyle: { color: colors.forcedColors ? swatch : histogramFill(swatch), borderColor: swatch, borderWidth: 1 },
        emphasis: { itemStyle: { color: colors.forcedColors ? swatch : mixChartColor(swatch, colors.surface, .65), borderColor: swatch } },
      }],
    };
  }
  if (data.mode === "numeric") {
    return {
      ...cartesian,
      tooltip: { trigger: "axis", ...tooltip },
      series: data.points.map((series, index) => ({
        type: node.kind === "scatter" ? "scatter" : "line",
        name: series.label,
        data: pointStyles ? series.values.map((value, point) => ({
          value, label:markLabel(String(value[0]),series.label),
          ...(style?.colorBy === "category" ? {itemStyle:{color:color(point,String(value[0]))}} : {}),
        })) : series.values,
        connectNulls: false,
        symbol: pointShape,
        symbolSize: node.kind === "scatter" ? 7 : 5,
        ...(node.kind === "scatter" ? {} : lineMark(index)),
        stack: node.stack ? "total" : undefined,
        itemStyle: { color: color(index, series.label), ...(node.kind === "scatter" ? scatterRim : {}) },
        areaStyle: node.kind === "area" ? { opacity, color: colors.forcedColors || style?.fill === "solid"
          ? color(index, series.label) : {
            type: "linear" as const, x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [{ offset: 0, color: color(index, series.label) },
              { offset: 1, color: chartColor.modifyAlpha(color(index, series.label), .08) ?? colors.surface }],
          } } : undefined,
      })),
    };
  }
  return {
    ...cartesian,
    series: data.series.map((series, index) => {
      const type = series.kind ?? (node.kind === "scatter" ? "scatter" : "line");
      const mixedBar = node.kind === "mixed" && type === "bar";
      return {
        type,
        z: node.kind === "mixed" ? type === "line" ? 4 : 2 : undefined,
        name: series.label,
        data: pointStyles || mixedBar ? series.values.map((value, point) => {
          if (value === null) return null;
          if (!pointStyles) return value === 0 ? {value,itemStyle:{borderWidth:0}} : value;
          const label = data.categories[point];
          const categoryColor = style?.colorBy === "category" ? color(point,label) : undefined;
          return { value, label:markLabel(label,series.label),
            itemStyle:{
              ...(mixedBar && value === 0 ? {borderWidth:0} : {}),
              ...(categoryColor ? {color:categoryColor} : {}),
              ...(style?.highlight && (style.highlight === label || style.highlight === series.label)
                ? {borderColor:colors.ink,borderWidth:2} : {}),
            } };
        }) : series.values,
        stack: node.stack ? "total" : undefined,
        connectNulls: false,
        symbol: pointShape,
        symbolSize: node.kind === "mixed" ? 6 : 5,
        barMaxWidth: 44,
        tooltip: {
          valueFormatter: (value: number) => displayValue(value, valueUnit(node, series.unit)),
        },
        itemStyle: {
          color: type === "line" ? lineColor(index) : color(index, series.label),
          ...(type === "scatter" ? scatterRim : {}),
          ...(mixedBar ? { color: mixedFill(index,series.label), borderColor: color(index,series.label), borderWidth: 1 } : {}),
          borderRadius: type === "bar" ? [4, 4, 0, 0] : undefined,
        },
        ...(type === "line" ? lineMark(index) : {}),
        areaStyle: node.kind === "area" ? { opacity, color: colors.forcedColors || style?.fill === "solid"
          ? color(index, series.label) : {
            type: "linear" as const, x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [{ offset: 0, color: color(index, series.label) },
              { offset: 1, color: chartColor.modifyAlpha(color(index, series.label), .08) ?? colors.surface }],
          } } : undefined,
      };
    }),
  };
}

function readChart(node: ChartNode, data: Data) {
  const x = axisTitle(node.x.label, node.x.unit);
  const y = axisTitle(node.y?.label ?? "数值", node.y?.unit ?? valueUnit(node));
  let columns: string[];
  let rows: TableRow[];
  let numericLabelColumns: number | undefined;
  function toCell(value: number | null, point?: Point) {
    return { value, point: value === null ? undefined : point };
  }
  if (data.mode === "flow") {
    columns = ["起点", "终点", axisTitle(node.series[0].label, valueUnit(node))];
    rows = data.flow.map(({ source, target, value }, index) => ({
      labels: [source, target], values: [toCell(value, { dataIndex: index, dataType: "edge" })],
    }));
  } else if (data.mode === "tree") {
    columns = [x, y];
    rows = data.treeReadout.map(({ id, path, value }) => ({
      labels: [path], values: [toCell(value, { key: id })],
    }));
  } else if (data.mode === "waterfall") {
    const unit = valueUnit(node);
    columns = [x, axisTitle("变化量", unit), axisTitle("累计值", unit)];
    rows = data.waterfall.map(({ name, change, total }, i) => ({
      labels: [name], values: [toCell(i === 0 ? null : change, { dataIndex: i, dimension: 0 }),
        toCell(total, { dataIndex: i, dimension: 1 })],
    }));
  } else if (data.mode === "funnel") {
    columns = [x, y];
    rows = data.slices.map(({ name, value }, i) => ({
      labels: [name], values: [toCell(value, { dataIndex: i })],
    }));
  } else if (data.mode === "slices") {
    let chartIndex = -1;
    columns = [x, y];
    rows = data.slices.map(({ name, value }) => {
      if (value !== null) chartIndex++;
      return { labels: [name], values: [toCell(value, { dataIndex: chartIndex })] };
    });
  } else if (data.mode === "heatmap") {
    const xLabels = node.categories ?? [], yLabels = node.yCategories ?? [];
    const cellValues = new Map(data.cells.map(([i, j, value]) => [heatKey(i, j), value]));
    const drawnIndex = new Map(data.cells.filter(([, , value]) => value !== null)
      .map(([i, j], index) => [heatKey(i, j), index]));
    columns = [x, axisTitle(node.y?.label ?? "行", node.y?.unit), axisTitle(node.series[0].label, valueUnit(node))];
    const cells = xLabels.length * yLabels.length <= SMALL_MATRIX_CELLS
      ? yLabels.flatMap((_, j) => xLabels.map((_, i) => [i, j, cellValues.get(heatKey(i, j)) ?? null] as const))
      : data.cells;
    rows = cells.map(([i, j, value]) => {
      const index = drawnIndex.get(heatKey(i, j));
      return { labels: [xLabels[i] ?? "", yLabels[j] ?? ""],
        values: [toCell(value, index === undefined ? undefined : { dataIndex: index })] };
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
    const [only] = data.points;
    // A single series already named by the y-axis adds no information per row.
    const hasSeriesColumn = data.points.length !== 1
      || axisTitle(only.label, valueUnit(node, only.unit)) !== y;
    numericLabelColumns = hasSeriesColumn ? 1 : 0;
    columns = hasSeriesColumn ? ["系列", x, y] : [x, y];
    rows = data.points.flatMap((series, i) => series.values.map(([valueX, value], index) => ({
      labels: hasSeriesColumn ? [series.label, chartNumber(valueX)] : [chartNumber(valueX)],
      values: [toCell(value, { seriesIndex: i, dataIndex: index })],
    })));
  } else {
    columns = [x, ...data.series.map((series) => axisTitle(series.label, valueUnit(node, series.unit)))];
    rows = data.categories.map((category, index) => ({
      labels: [category],
      values: data.series.map((series, i) => toCell(series.values[index] ?? null, { dataIndex: index, seriesIndex: i })),
    }));
  }
  const labelColumns = numericLabelColumns ?? rows[0]?.labels.length ?? columns.length;
  return { columns, rows, labelColumns };
}

function describeChoice(node: ChartNode, data: Data, clicked: Point): Choice | null {
  const index = clicked.dataIndex;
  const seriesIndex = clicked.seriesIndex ?? 0;
  if (data.mode === "tree") {
    const datum = clicked.data;
    const id = clicked.key ?? (datum && typeof datum === "object" && "id" in datum ? datum.id : null);
    const entry = data.treeReadout.find((row) => row.id === id);
    return entry ? { label: `${entry.path} · ${displayValue(entry.value, valueUnit(node))}` } : null;
  }
  if (index === undefined) return null;
  if (data.mode === "flow") {
    if (clicked.dataType === "node") {
      const name = node.graphNodes?.[index];
      return name ? { label: name } : null;
    }
    const item = data.flow[index];
    return item ? { label: `${item.source} → ${item.target} · ${displayValue(item.value, valueUnit(node))}` } : null;
  }
  if (data.mode === "waterfall") {
    const item = data.waterfall[index];
    if (!item) return null;
    const unit = valueUnit(node);
    if (index === 0) return { label: `${item.name} · 起点 ${displayValue(item.total, unit)}` };
    if (clicked.dimension === 0) return { label: `${item.name} · 变化 ${displayValue(item.change, unit)}` };
    if (clicked.dimension === 1) return { label: `${item.name} · 累计 ${displayValue(item.total, unit)}` };
    return { label: `${item.name} · 变化 ${displayValue(item.change, unit)} · 累计 ${displayValue(item.total, unit)}` };
  }
  if (data.mode === "funnel") {
    const item = data.slices[index];
    return item ? { label: `${item.name} · ${displayValue(item.value, valueUnit(node))}` } : null;
  }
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
    return entry ? { label: `${entry.label} · ${displayValue(entry.count, node.y?.unit ?? "项")}` } : null;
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

export function PanelChartNode({ node: original, path }: { node: ChartNode; path: string }) {
  const annotation = useContext(FigureAnnotationContext);
  const visibleSeries = useContext(SharedFigureSeriesContext);
  const filteredIndex = original.kind === "bar" && original.series.length === 2 && visibleSeries
    ? original.series.findIndex(series=>series.label===visibleSeries) : -1;
  const node = useMemo(()=>filteredIndex < 0 ? original : {...original,series:[original.series[filteredIndex]!]},
    [original,filteredIndex]);
  const { scope } = usePanel();
  const { selection, select } = useSelection();
  const sharedPeriod = useContext(SharedPeriodContext);
  const sharedScale = useContext(SharedFigureScaleContext);
  const [readoutOpen, setReadoutOpen] = useChartReadout(path);
  const [barWidth, setBarWidth] = useState<number>();
  const [hiddenSlices, setHiddenSlices] = useState<ReadonlySet<string>>(() => new Set());
  const outerTitle = useContext(FigureTitleContext);
  const title = node.title ?? outerTitle;
  const preview = useContext(FigurePreviewContext);
  const data = useMemo(() => buildChartData(node, scope), [node, scope]);
  const dynamic = node.series.some(({values}) => values && !Array.isArray(values));
  const dynamicPlotEmpty = dynamic && data.mode === "numeric" &&
    !data.points.some(series => series.values.some(([, value]) => value !== null));
  const style = node.appearance;
  const geometry = !!(style?.lineStyle || style?.pointShape || style?.colorBy === "category" ||
    style?.grid !== undefined || style?.labels && style.labels !== "auto" || style?.highlight || style?.fill);
  // Computed series already follow panel parameters. Do not add a second
  // chart-local horizon control with a potentially different current value.
  const comparison = useMemo(() => dynamic || sharedScale || geometry || style?.legend !== undefined
    ? null : comparisonFrom(node, data), [node, data, dynamic, geometry, style?.legend, sharedScale]);
  const colors = useChartColors();
  const styledPalette = useMemo(() => {
    const palette = node.kind === "line" && node.series.length === 1
      ? [colors.readingLine] : colors.series;
    const choose = chartColorPicker(style, colors, palette);
    return node.series.map((item, index) => choose(index,item.label));
  },[style,colors,node.kind,node.series]);
  const legend = style?.legend ?? node.legend;
  const annual = useMemo(() => {
    if (sharedScale || dynamic || geometry || comparison || node.kind !== "line") return null;
    if (data.mode === "numeric" && (/年份|年度|year/i.test(node.x.label) || node.x.unit === "年")) {
      const years = [...new Set(data.points.flatMap(item => item.values.map(([year]) => year)))].sort((a,b) => a-b);
      if (years.length < 9 || years.some(year => !Number.isInteger(year) || year < 1800 || year > 2199)) return null;
      return { years, series: data.points.map((item, index) => ({
        name: item.label, color: styledPalette[index] ?? colors.line, dash: index % 2 === 1,
        points: item.values,
      })) };
    }
    if (data.mode !== "categorical" || data.categories.length < 9) return null;
    const labels = data.categories;
    if (labels.some(value => !/^(?:18|19|20|21)\d{2}(?:年)?$/.test(value))) return null;
    const years = labels.map(label => Number(label.replace("年", "")));
    if (years.some((year, index) => index > 0 && year <= years[index - 1])) return null;
    if (data.series.some(item => item.values.length !== years.length)) return null;
    return {
      years,
      series: data.series.map((item, index) => ({
        name: item.label, color: styledPalette[index] ?? colors.line, dash: index % 2 === 1,
        points: years.map((year, point) => [year, item.values[point] ?? null] as [number, number | null]),
      })),
    };
  }, [sharedScale, dynamic, comparison, geometry, node.kind, node.x.label, node.x.unit, data, styledPalette, colors.line]);
  const common = useMemo(() => sharedScale || comparison || annual || geometry ? null : commonChartData(node, data), [sharedScale, comparison, annual, geometry, node, data]);
  const hasLegend = !useContext(SharedFigureLegendContext) && (legend ?? node.series.length > 1);
  const cartesianFrame = !hasCartesianFooter(node) ? undefined : legendBelowPlot(node) && hasLegend ? "legend" : "plain";
  const pie = node.kind === "pie" && data.mode === "slices" && !(style?.highlight || style?.labels && style.labels !== "auto");
  const periodIndex = sharedPeriod?.year === undefined ? -1
    : data.categories.findIndex(label => canonicalYear(label) === sharedPeriod.year);
  const activeSelection = sharedPeriod
    ? periodIndex < 0 ? null : {path, label: data.categories[periodIndex]!, itemIndex: periodIndex, seriesIndex: 0}
    : selection?.path === path && (filteredIndex < 0 || (selection.seriesIndex ?? 0) === filteredIndex)
      ? selection : null;
  const bar = node.kind === "bar";
  const styledIndex = style?.highlight ? data.categories.indexOf(style.highlight) : -1;
  const focusIndex = activeSelection?.itemIndex ?? (styledIndex >= 0 ? styledIndex : node.highlight);
  const focusSeries = filteredIndex >= 0 ? 0 : activeSelection?.seriesIndex ?? 0;
  const focusValue = focusIndex !== undefined ? data.series[focusSeries]?.values[focusIndex] : undefined;
  const rank = bar && !!node.horizontal;
  const longRank = rank && hasLongBarLabels(data.categories);
  const minRankHeight = longRank && data.categories.length <= 8
    ? data.categories.length * (Math.ceil(colors.fontSize * 1.28) * 2 + 4) + (hasLegend ? 72 : 48)
    : undefined;
  const barHasValues = bar && data.series.some(item => item.values.some(value => value != null));
  const barAnnotation = annotation && "series" in annotation &&
    data.series.some(series=>series.label===annotation.series &&
      typeof series.values[data.categories.indexOf(annotation.category)] === "number") ? annotation : undefined;
  const options = useMemo(() => {
    if (bar) return barHasValues ? barOptions({
      categories: data.categories, series: data.series, horizontal: node.horizontal, stacked: node.stack, plotWidth: rank ? barWidth : undefined,
      palette: node.palette, appearance:style, legend: hasLegend, annotation:barAnnotation,
      unit: valueUnit(node), scale: sharedScale, pairedSeriesIndex: filteredIndex >= 0 ? filteredIndex : undefined, selected: focusIndex !== undefined ? { category: focusIndex, series: focusSeries } : undefined,
    }, colors) : null;
    return dynamicPlotEmpty || comparison || annual || common || pie ? null : makeOptions(node, data, colors, hiddenSlices, sharedScale);
  }, [dynamicPlotEmpty, bar, barHasValues, focusIndex, focusSeries, comparison, annual, common, pie, node, data, colors, hiddenSlices, style, hasLegend, sharedScale, filteredIndex, rank, barWidth, barAnnotation]);
  const entries = (node.kind === "pie" || node.kind === "ring") && data.mode === "slices"
    ? data.slices.filter(({ value }) => value !== null) : [];
  const names = distinctLabels(entries.map(({ name }) => name));
  const sliceColor = chartColorPicker(style, colors, colors.circular);
  const firstCategory = data.categories[0];
  const accentsCategory = style?.colorBy === "category" || (!style?.colorBy && firstCategory !== undefined &&
    style?.colors && Object.hasOwn(style.colors, firstCategory));
  const accent = bar ? chartColorPicker(style, colors, [colors.bars[node.palette ?? "purple"].strong])(
    0, accentsCategory ? firstCategory : node.series[0]?.label)
    : node.kind === "ring" || node.kind === "pie" ? sliceColor(0, entries[0]?.name) : styledPalette[0];
  const slices = entries.map(({ value, name }, index) => ({
    label: names[index], value: value!, color: sliceColor(index, name), index,
  }));
  const ringSummary = node.kind === "ring" && style?.labels !== "none"
    ? ringFocus(slices, hiddenSlices,
      (activeSelection?.itemIndex === undefined ? undefined : slices[activeSelection.itemIndex]?.label) ?? style?.highlight)
    : undefined;
  const circularLegend = (legend ?? true) && slices.length > 0 && (
    <CircularLegend label={`${labels[node.kind]}图例`} slices={slices} hidden={hiddenSlices}
      unit={valueUnit(node)} focus={ringSummary?.label} compactPercent={node.kind === "ring"}
      onToggle={(name) => setHiddenSlices(previous => {
        const next = new Set(previous);
        if (next.delete(name)) return next;
        // Both circular renderers need at least one positive slice to keep
        // the plot visible. Zero-value legend entries can still be toggled.
        const hasArea = slices.some(slice => slice.label === name && slice.value > 0);
        if (!hasArea || slices.some(slice => slice.label !== name && !next.has(slice.label) && slice.value > 0)) next.add(name);
        return next;
      })} />
  );
  const plotLabel = `${title ?? axisTitle(node.x.label, node.x.unit)}（${labels[node.kind]}）`;

  function selectPoint(point: Point) {
    if (!node.select) return;
    const choice = describeChoice(node, data, point);
    const year = sharedPeriod && point.dataIndex !== undefined && canonicalYear(data.categories[point.dataIndex] ?? "");
    if (year) { sharedPeriod.pick(year); return; }
    if (!choice) return;
    const label = (node.select === "series" && choice.series) || choice.label;
    const originalPoint = filteredIndex >= 0 ? {...point,seriesIndex:filteredIndex} : point;
    select({ path, label, itemIndex: point.dataIndex, seriesIndex: originalPoint.seriesIndex ?? 0,
      datumKey: pointKey(originalPoint),
      ...(dynamic ? { isCurrent: next => {
        const updated = describeChoice(node, buildChartData(node, next), point);
        return !!updated && ((node.select === "series" && updated.series) || updated.label) === label;
      } } : {}),
    });
  }
  const readout = useMemo(() => readChart(node, data), [data, node]);
  const [copyStatus, setCopyStatus] = useState("");
  const copyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  const copy = readout.rows.length ? {
    status: copyStatus, run: () => {
      // Keep the exact numeric values; absent data stays empty. Text cells
      // are safe to paste into spreadsheet applications as literals.
      const textCell = (value: string) => {
        const cell = value.replace(/[\t\r\n]+/g, " ").trim();
        return /^[=+@-]/.test(cell) ? "'" + cell : cell;
      };
      const text = [readout.columns.map(textCell),
        ...readout.rows.map(({labels,values}) => [...labels.map((label, column) => column >= readout.labelColumns ? label : textCell(label)),...values.map(({value}) => value == null ? "" : String(value))])]
        .map(row => row.join("\t")).join("\n");
      window.clearTimeout(copyTimer.current);
      void writeClipboard(text).then(() => setCopyStatus("已复制数据"), () => setCopyStatus("复制失败"))
        .finally(() => {
          window.clearTimeout(copyTimer.current);
          copyTimer.current = window.setTimeout(() => setCopyStatus(""), 1800);
        });
    },
  } : undefined;
  const waterfallTotal = data.mode === "waterfall" ? data.waterfall.at(-1)?.total : undefined;

  const isSelectedPoint = (point: Point) => activeSelection !== null && (sharedPeriod
    ? activeSelection.itemIndex === point.dataIndex && (point.seriesIndex ?? 0) === 0
    : pointKey(filteredIndex < 0 ? point : {...point,seriesIndex:filteredIndex}) ===
      (activeSelection as import("./selection").PanelSelection).datumKey);
  const dataTable = (
    <div className="panel-readout">
        <div className="table-scroll">
          <table aria-label="图表数据">
            <thead>
              <tr>{readout.columns.map((column, index) => <th key={index} scope="col" data-numeric={index >= readout.labelColumns}>{column}</th>)}</tr>
            </thead>
            <tbody>
              {readout.rows.map(({ labels, values }, index) => (
                <tr key={index} data-selected={values.some(({point}) => point && isSelectedPoint(point)) || undefined}>
                  {labels.map((label, column) => <td key={column} data-numeric={column >= readout.labelColumns}>{label}</td>)}
                  {values.map(({ value, point }, column) => {
                    const cell = chartNumber(value);
                    return <td key={labels.length + column} data-numeric>
                      {node.select && point
                        ? <Button variant="quiet" className="chart-data-point"
                          aria-pressed={isSelectedPoint(point)}
                          aria-label={`选择 ${labels.join(" · ")} · ${readout.columns[labels.length + column]} ${cell}`}
                          onClick={() => selectPoint(point)}>{cell}</Button>
                        : cell}
                    </td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
  );
  return (
    <figure className={comparison ? "panel-chart has-trend" : "panel-chart"} data-chart-kind={node.kind} data-chart-accent={accent} data-chart-density={style?.density}
      data-reading-figure={!comparison && node.series.length === 1 && (node.kind === "line" || node.kind === "area") || undefined}
      aria-label={title ?? labels[node.kind]}>
      {!comparison && <figcaption className="figure-heading">
        {title && <h3>{title}</h3>}
        <FigureActions label="图表选项" disclosure="查看数据" open={readoutOpen} copy={copy}
          toggle={() => setReadoutOpen((open) => !open)} />
      </figcaption>}
      {!comparison && <FigureInsight />}
      {barAnnotation && <span className="sr-only" data-message-copy-body>
        {barAnnotation.series}，{barAnnotation.category}：{barAnnotation.text}
      </span>}
      {comparison && preview ? (
        <Tabs className="trend-preview-tabs" value={readoutOpen ? "data" : "trend"}
          onValueChange={value => setReadoutOpen(value === "data")}>
          <TabsList aria-label="资产增长明细视图">
            <TabsTrigger value="trend">趋势</TabsTrigger>
            <TabsTrigger value="data">数据</TabsTrigger>
          </TabsList>
          <TabsContent value="trend"><TrendComparison {...comparison} insight={<FigureInsight />} palette={style && [styledPalette[comparison.highIndex] ?? colors.line, styledPalette[1-comparison.highIndex] ?? colors.line]} title={plotLabel} preview
            onPick={node.select ? (index, upper) => selectPoint({dataIndex: index, seriesIndex: upper ? comparison.highIndex : 1 - comparison.highIndex}) : undefined} />
          </TabsContent>
          <TabsContent value="data">{dataTable}</TabsContent>
        </Tabs>
      ) : comparison ? (
        <TrendComparison {...comparison} insight={<FigureInsight />} palette={style && [styledPalette[comparison.highIndex] ?? colors.line, styledPalette[1-comparison.highIndex] ?? colors.line]} title={title ?? "双系列对比"}
          actions={<FigureActions label="图表选项" disclosure="查看数据" open={readoutOpen} copy={copy} toggle={() => setReadoutOpen(open => !open)} />}
          onPick={node.select ? (index, upper) => selectPoint({dataIndex: index, seriesIndex: upper ? comparison.highIndex : 1 - comparison.highIndex}) : undefined} />
      ) : dynamicPlotEmpty ? <p role="status" className="panel-note">当前参数下暂无可绘制的数据。</p>
      : annual ? (
        <div className="annual-plot">
          <div className="panel-chart-axis">{axisNames(node).y}</div>
          <AnnualTrendChart first={annual.years[0]!} last={annual.years[annual.years.length - 1]!}
            series={annual.series} label={plotLabel} legend={legend ?? annual.series.length > 1}
            linkedYear={sharedPeriod ? periodIndex >= 0 ? Number(sharedPeriod.year) : null : undefined}
            onYear={(year, seriesIndex) => {
              const dataIndex = data.mode === "numeric" ? data.points[seriesIndex]?.values.findIndex(p => p[0] === year)
                : annual.years.indexOf(year);
              if (dataIndex !== undefined && dataIndex >= 0) selectPoint({ dataIndex, seriesIndex });
            }} />
        </div>
      ) : pie ? <CircularComposition legend={circularLegend}>
        <PiePlot slices={slices} hidden={hiddenSlices} label={plotLabel}
          onPick={(dataIndex) => selectPoint({ dataIndex })} />
      </CircularComposition> : common ? (
        <CommonChart chart={common} label={plotLabel} colors={styledPalette}
          xLabel={node.x.label === "类别" && !node.x.unit ? "" : axisTitle(node.x.label, node.x.unit)} yLabel={axisTitle(node.y?.label ?? "数值", valueUnit(node))}
          legend={hasLegend}
          select={(dataIndex, seriesIndex) => selectPoint({ dataIndex, seriesIndex })} />
      ) : bar ? <>
        {focusIndex !== undefined && focusValue != null
          ? <output className="bar-readout" aria-label={activeSelection ? `已选：${activeSelection.label}` : undefined}>
              <span>{data.series.length > 1 ? `${data.series[focusSeries]?.label} · ` : ""}{data.categories[focusIndex]}</span>
              <strong>{chartNumber(focusValue)}{valueUnit(node) && <small>{valueUnit(node)}</small>}</strong>
            </output>
          : <div className="panel-chart-axis">{axisNames(node).y}</div>}
        {options ? <ChartView options={options} onPointClick={selectPoint} label={plotLabel} renderer="svg"
          onWidth={rank ? setBarWidth : undefined} minHeight={minRankHeight} />
          : <p role="status" className="panel-note bar-empty">暂无可绘制的数据</p>}
        {barHasValues && data.series.some(item => item.values.some(value => value === null)) &&
          <p className="panel-note">— 表示缺失数据，不是 0。</p>}
      </> : node.kind === "ring" && options ? (
        <CircularComposition legend={circularLegend}>
          <div className="ring-stage">
            <ChartView options={options} onPointClick={selectPoint} label={plotLabel} />
            <RingFocus focus={ringSummary} />
          </div>
        </CircularComposition>
      ) : options && <>
        {data.mode === "heatmap" ? <div className="panel-chart-meta">
          <span className="panel-chart-axis">{axisNames(node)[node.horizontal ? "x" : "y"]}</span>
          <HeatScale node={node} data={data} colors={colors} />
        </div> : waterfallTotal !== undefined ? <div className="panel-chart-meta">
          <span className="panel-chart-axis">{axisNames(node).y}</span>
          <span className="panel-chart-axis waterfall-total">
            {data.truncated ? "已显示项累计" : "期末累计"} <strong>{displayValue(waterfallTotal, valueUnit(node))}</strong>
          </span>
        </div> : "yAxis" in options && <div className="panel-chart-axis">{axisNames(node)[node.horizontal ? "x" : "y"]}</div>}
        <ChartView options={options} onPointClick={selectPoint} label={plotLabel}
          cartesianFrame={cartesianFrame} />
      </>}
      {data.truncated && <p className="panel-note">数据点过多，只显示前 120 项。</p>}
      {!bar && activeSelection && <output className="panel-selection">已选：{activeSelection.label}</output>}
      {readoutOpen && !(comparison && preview) && dataTable}
    </figure>
  );
}
