import type { EChartsCoreOption } from "echarts/core";
import { chartColorPicker, mixChartColor, type ChartAppearance } from "./chartAppearance";
import { horizontalBarLabels } from "./horizontalBarLabels";
import { chartText, chartTooltip, type ChartColors } from "./theme";

export type BarPalette = "blue" | "orange" | "teal" | "purple";

type Series = { label: string; values: (number | null)[] };
type BarOptions = {
  categories: string[];
  series: Series[];
  horizontal?: boolean;
  plotWidth?: number;
  stacked?: boolean;
  palette?: BarPalette;
  pairedSeriesIndex?: number;
  appearance?: ChartAppearance;
  legend: boolean;
  selected?: { category?: number; series?: number };
  unit?: string;
  annotation?: {series:string;category:string;text:string};
  scale?: {min: number; max: number; interval: number};
};

export function barOptions(spec: BarOptions, colors: ChartColors): EChartsCoreOption {
  const { categories, series, horizontal, stacked, selected, appearance } = spec;
  const visibleLegend = appearance?.legend ?? spec.legend;
  const single = series.length === 1;
  const annotate = single && !horizontal && categories.length <= 6;
  const annotation = !horizontal && !stacked ? spec.annotation : undefined;
  const annotationIndex = annotation ? categories.indexOf(annotation.category) : -1;
  const annotationSeries = annotation ? series.findIndex(item=>item.label===annotation.series) : -1;
  const annotationValue = series[annotationSeries]?.values[annotationIndex];
  const annotated = annotation && annotationIndex >= 0 && typeof annotationValue === "number" &&
    Number.isFinite(annotationValue) ? annotation : undefined;
  const dense = categories.length > 9 || appearance?.density === "compact";
  const signed = series.some(item => item.values.some(value => value != null && value < 0));
  const primary = colors.bars[spec.palette ?? "purple"];
  const alternative = spec.palette === "orange" ? colors.bars.blue : colors.bars.orange;
  const shades = [primary, alternative, ...Object.values(colors.bars).filter(shade => shade !== primary && shade !== alternative)];
  const seriesColors = spec.pairedSeriesIndex !== undefined
    ? [spec.pairedSeriesIndex === 0 ? primary.quiet : primary.strong]
    : series.length === 2 && !stacked ? [primary.quiet, primary.strong]
    : shades.map(shade => stacked ? shade.quiet : shade.strong);
  const byCategory = appearance?.colorBy === "category";
  const styleKey = (seriesLabel: string, category: string) =>
    byCategory || (!appearance?.colorBy && appearance?.colors && Object.hasOwn(appearance.colors, category))
      ? category : seriesLabel;
  const visibleFocus = !!appearance?.highlight &&
    (categories.includes(appearance.highlight) || series.some(entry => entry.label === appearance.highlight));
  const isFocused = (seriesIndex: number, point: number) => selected
    ? selected.category === point && (selected.series ?? 0) === seriesIndex
    : visibleFocus && (appearance?.highlight === categories[point] || appearance?.highlight === series[seriesIndex]?.label);
  const useColors = Boolean(appearance?.palette || appearance?.colorBy || appearance?.color || appearance?.colors);
  const choose = chartColorPicker(appearance, colors, useColors && appearance?.colorBy !== "uniform"
    ? shades.map(shade => shade.strong) : seriesColors);
  const pointLabel = (isSelected: boolean) => appearance?.labels === "all" ||
    (appearance?.labels === "focus" ? isSelected : appearance?.labels !== "none" && annotate);
  const text = chartText(colors);
  const rank = horizontal ? horizontalBarLabels(categories, spec.plotWidth ?? 400, colors.fontSize) : undefined;
  // Give short labels their measured glyph bounds. A fixed truncation box
  // makes the axis skip readable ticks when a chart moves into a narrower cell.
  const shortTicks = !horizontal && !dense &&
    categories.every(label => Array.from(label).length <= 8);
  const categoryAxis = {
    type: "category", data: categories, inverse: !!horizontal,
    axisTick: { show: false }, axisLine: { show: false },
    axisLabel: rank ? { ...text, margin: 8, lineHeight: Math.ceil(colors.fontSize * 1.28),
      formatter: rank.formatter, ...(categories.length <= 8 ? {interval:0, hideOverlap:false} : {hideOverlap:true}) }
      : { ...text, margin: 8, hideOverlap: true, overflow: "truncate",
          ...(shortTicks ? { interval: 0 } : { width: dense ? 46 : 84 }) },
  };
  const tick = (value: number) => {
    const absolute = Math.abs(value);
    const number = absolute >= 10000 || (absolute > 0 && absolute < .01) ? value.toExponential(1) : String(value);
    return signed && value > 0 ? `+${number}` : number;
  };
  const valueAxis = {
    ...spec.scale,
    type: "value", position: horizontal ? "bottom" : "left", splitNumber: dense ? 3 : 4,
    axisLine: { show: false }, axisTick: { show: false },
    axisLabel: { ...text, hideOverlap: true, overflow: "truncate", width: 68, showMinLabel: true, showMaxLabel: true,
      formatter: tick },
    splitLine: { show: appearance?.grid !== false, lineStyle: { color: colors.grid } },
  };
  const axes = horizontal
    ? { xAxis: valueAxis, yAxis: categoryAxis }
    : { xAxis: categoryAxis, yAxis: valueAxis };
  // Categorized columns have no separate x-axis title but share the tick row with adjacent plots.
  const grid = { left: rank ? rank.gutter + 12 : 55, right: horizontal ? 16 : 10,
    top: visibleLegend ? 40 : annotated || annotate || appearance?.labels === "all" || appearance?.labels === "focus" ? 29 : 14, bottom: horizontal ? 32 : annotationValue !== undefined && annotationValue !== null && annotationValue < 0 ? 58 : 42 };
  const media = horizontal ? undefined : [{ query: { maxWidth: 420 }, option: {
    grid: { ...grid, left: 46, right: 8 },
    ...(shortTicks ? {} : { xAxis: { axisLabel: { width: dense ? 34 : 54 } } }),
  } }, { option: { grid, ...axes } }];
  const zeroData = single && categories.length <= 9
    ? series[0]!.values.flatMap((value, index) => (value === null || value === 0 && pointLabel(isFocused(0, index)) && !(annotated && annotationSeries === 0 && index === annotationIndex))
        ? [{ name: value === null ? "缺失" : "零值", value: value === null ? "—" : "0",
          coord: horizontal ? [0, categories[index]] : [categories[index], 0] }] : [])
    : [];
  return {
    animation: false,
    ...axes,
    grid,
    legend: { show: visibleLegend, data: series.map(item => item.label), type: "scroll", top: 2, right: 0,
      icon: "roundRect", itemWidth: 12, itemHeight: 8, itemGap: 14, textStyle: text, pageTextStyle: text,
      selectedMode: false },
    tooltip: { ...chartTooltip(colors), trigger: "axis", axisPointer: { type: "line", lineStyle: { color: colors.grid } },
      valueFormatter: (value: unknown) => typeof value === "number" ? String(value) + (spec.unit ? ` ${spec.unit}` : "") : "—" },
    media,
    series: series.map((item, index) => ({
      name: item.label, type: "bar",
      itemStyle: { color: useColors ? choose(index, item.label) : seriesColors[index] },
      barMaxWidth: categories.length < 5 && !horizontal ? 52 : dense ? 16 : 27,
      barCategoryGap: dense ? "36%" : "43%",
      barGap: "16%",
      stack: stacked ? "bars" : undefined,
      stackStrategy: "samesign",
      data: item.values.map((value, point) => {
        if (value === null) return null;
        const negative = value < 0;
        const isSelected = isFocused(index, point);
        const emphasized = !!selected || visibleFocus;
        const rounded = !stacked || !series.slice(index + 1).some(next => {
          const following = next.values[point];
          return following != null && (negative ? following < 0 : following > 0);
        });
        const radius = !rounded ? 0 : horizontal
          ? negative ? [5, 0, 0, 5] : [0, 5, 5, 0]
          : negative ? [0, 0, 5, 5] : [5, 5, 0, 0];
        const shade = single && negative ? alternative : primary;
        const override = useColors ? choose(byCategory ? point : index, styleKey(item.label, categories[point]!)) : undefined;
        const rawFill = override ?? (single ? emphasized && !isSelected ? shade.quiet : shade.strong : seriesColors[index]!);
        const fill = appearance?.fill === "light" || appearance?.fill === "medium"
          ? mixChartColor(rawFill, colors.surface, appearance.fill === "light" ? .62 : .82)
          : rawFill;
        // A narrow internal highlight leaves the zero baseline and exact bar extent intact.
        const supporting = emphasized && !isSelected;
        const material = single && !stacked && !colors.forcedColors && !dense && value !== 0 && (!appearance?.fill || appearance.fill === "satin")
          ? { type: "linear", x: 0, y: 0, x2: horizontal ? 0 : 1, y2: horizontal ? 1 : 0,
            colorStops: [
              {offset: 0, color: mixChartColor(fill, colors.surface, supporting ? .72 : .67)},
              {offset: .24, color: mixChartColor(fill, colors.surface, .9)},
              {offset: 1, color: fill},
            ] }
          : fill;
        return { value,
          ...(pointLabel(isSelected) && value !== 0 && !(annotated && index===annotationSeries && point===annotationIndex) ? {label: {
            show: true, position: horizontal ? negative ? "left" : "right" : negative ? "bottom" : "top", distance: 5,
            ...chartText(colors, isSelected ? primary.strong : colors.caption),
            fontWeight: isSelected ? 650 : 450, formatter: () => tick(value),
          }} : {}),
          itemStyle: { borderRadius: radius,
          color: single ? material : appearance?.fill === "light" || appearance?.fill === "medium" ? fill : override ?? seriesColors[index],
          ...(override && emphasized && !isSelected ? { opacity: .67 } : {}),
          ...(isSelected && (!single || useColors) ? { borderColor: colors.ink, borderWidth: 2 } : {}),
        } };
      }),
      markLine: index === 0 ? { silent: true, animation: false, symbol: "none",
        label: { show: false }, lineStyle: { type: "solid", color: colors.caption, opacity: .58 },
        data: [horizontal ? { xAxis: 0 } : { yAxis: 0 }],
      } : undefined,
      markPoint: ((index === 0 && zeroData.length) || (annotated && index === annotationSeries)) ? {
        silent: true, symbol: "circle", symbolSize: 1, itemStyle: { color: "transparent" },
        label: { show: true, position: horizontal ? "right" : "top", distance: 5,
          ...text, formatter: "{c}" },
        data: [
          ...(index === 0 ? zeroData : []),
          ...(annotated && index === annotationSeries ? [{
            coord:[annotated.category,annotationValue],
            symbolSize:5, itemStyle:{color:colors.ink},
            label:{
              show:true, position:(annotationValue ?? 0) < 0 ? "bottom" : "top",
              ...text,color:colors.ink, distance:7, formatter:()=>annotated.text,
              width:150, overflow:"truncate", backgroundColor:colors.surface, padding:[2,4],
            },
          }] : []),
        ],
      } : undefined,
    })),
  };
}
