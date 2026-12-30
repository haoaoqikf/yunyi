import { color as chartColor, format } from "echarts/core";
import { chartHeatPalette, mixChartColor } from "../design-system/charts/chartAppearance";
import { chartText, chartTooltip, inkOnChartFill, type ChartColors } from "../design-system/charts/theme";
import { type ChartNode } from "./chartData";
import { chartOptionStyle, type Data, chartNumber, displayValue, valueUnit, axisNames, hasCartesianFooter, legendBelowPlot, SMALL_MATRIX_CELLS, heatKey, heatScale } from "./chartPresentation";
import { circularOptions, flowOptions, treeOptions, funnelOptions } from "./nonCartesianOptions";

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

export function makeOptions(node: ChartNode, data: Data, colors: ChartColors, hiddenSlices: ReadonlySet<string>, scale?: import("../answerComposition").FigureScale) {
  if (data.mode === "slices" && (node.kind === "ring" || node.kind === "pie")) {
    return circularOptions(node, data, colors, hiddenSlices);
  }
  if (data.mode === "flow") return flowOptions(node, data, colors);
  if (data.mode === "tree") return treeOptions(node, data, colors);
  if (data.mode === "funnel") return funnelOptions(node, data, colors);

  const { style, palette, color, labelShown } = chartOptionStyle(node, colors);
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
