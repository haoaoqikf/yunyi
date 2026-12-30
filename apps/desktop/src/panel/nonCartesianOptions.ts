import { color as chartColor, format } from "echarts/core";
import { chartColorPicker, mixChartColor } from "../design-system/charts/chartAppearance";
import { circularDiameter } from "../design-system/charts/CircularChart";
import { distinctLabels } from "./commonChartData";
import { chartText, chartTooltip, inkOnChartFill, type ChartColors } from "../design-system/charts/theme";
import { type ChartNode } from "./chartData";
import { chartOptionStyle, type Data, displayValue, valueUnit } from "./chartPresentation";

export function circularOptions(node: ChartNode, data: Data, colors: ChartColors, hiddenSlices: ReadonlySet<string>) {
  const { style, labelShown } = chartOptionStyle(node, colors);
  const tooltip = chartTooltip(colors);
  const sliceColor = chartColorPicker(style, colors, colors.circular);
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

export function flowOptions(node: ChartNode, data: Data, colors: ChartColors) {
  const { style, color, labelShown } = chartOptionStyle(node, colors);
  const tooltip = chartTooltip(colors);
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

export function treeOptions(node: ChartNode, data: Data, colors: ChartColors) {
  const { style, palette, color, labelShown } = chartOptionStyle(node, colors);
  const tooltip = chartTooltip(colors);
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

export function funnelOptions(node: ChartNode, data: Data, colors: ChartColors) {
  const { style, color, labelShown } = chartOptionStyle(node, colors);
  const tooltip = chartTooltip(colors);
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
