import type { EChartsCoreOption } from "echarts/core";
import { chartText, chartTooltip, type ChartColors } from "./theme";

export type BarPalette = "blue" | "orange" | "teal" | "purple";

type Series = { label: string; values: (number | null)[] };
type BarOptions = {
  categories: string[];
  series: Series[];
  horizontal?: boolean;
  stacked?: boolean;
  palette?: BarPalette;
  legend: boolean;
  selected?: { category?: number; series?: number };
  unit?: string;
};

export function barOptions(spec: BarOptions, colors: ChartColors): EChartsCoreOption {
  const { categories, series, horizontal, stacked, selected } = spec;
  const single = series.length === 1;
  const annotate = single && !horizontal && categories.length <= 6;
  const dense = categories.length > 9;
  const signed = series.some(item => item.values.some(value => value != null && value < 0));
  const primary = colors.bars[spec.palette ?? "purple"];
  const alternative = spec.palette === "orange" ? colors.bars.blue : colors.bars.orange;
  const seriesColors = series.length === 2 && !stacked
    ? [primary.quiet, primary.strong]
    : [primary, alternative, ...Object.values(colors.bars).filter(shade => shade !== primary && shade !== alternative)]
      .map(shade => stacked ? shade.quiet : shade.strong);
  const text = chartText(colors);
  // Leave room for longer labels on desktop but never borrow a fixed width from a narrow reading lane.
  const rankLabelWidth = Math.min(188, Math.max(96, ...categories.map(label => label.length * 13)));
  // Compact labels must be measured as text, not as fixed-width boxes that compete
  // for room with the adjacent categories on narrow reading surfaces.
  const shortTicks = !horizontal && categories.length <= 5 &&
    categories.every(label => Array.from(label).length <= 3);
  const categoryAxis = {
    type: "category", data: categories, inverse: !!horizontal,
    axisTick: { show: false }, axisLine: { show: false },
    axisLabel: { ...text, margin: 8, hideOverlap: true, overflow: "truncate",
      ...(horizontal ? { width: rankLabelWidth } : shortTicks ? { interval: 0 } : { width: dense ? 46 : 84 }) },
  };
  const tick = (value: number) => {
    const absolute = Math.abs(value);
    const number = absolute >= 10000 || (absolute > 0 && absolute < .01) ? value.toExponential(1) : String(value);
    return signed && value > 0 ? `+${number}` : number;
  };
  const valueAxis = {
    type: "value", position: horizontal ? "bottom" : "left", splitNumber: dense ? 3 : 4,
    axisLine: { show: false }, axisTick: { show: false },
    axisLabel: { ...text, hideOverlap: true, overflow: "truncate", width: 68, showMinLabel: true, showMaxLabel: true,
      formatter: tick },
    splitLine: { lineStyle: { color: colors.grid } },
  };
  const axes = horizontal
    ? { xAxis: valueAxis, yAxis: categoryAxis }
    : { xAxis: categoryAxis, yAxis: valueAxis };
  // Categorized columns have no separate x-axis title but share the tick row with adjacent plots.
  const grid = { left: horizontal ? rankLabelWidth + 12 : 55, right: horizontal ? 16 : 10,
    top: spec.legend ? 40 : annotate ? 24 : 14, bottom: horizontal ? 32 : 42 };
  const media = [{ query: { maxWidth: 420 }, option: {
    grid: { ...grid, left: horizontal ? 95 : 46, right: horizontal ? 12 : 8 },
    ...(horizontal
      ? { yAxis: { axisLabel: { width: 82 } } }
      : shortTicks ? {} : { xAxis: { axisLabel: { width: dense ? 34 : 54 } } }),
  } }, { option: { grid, ...axes } }];
  const zeroData = single && !dense
    ? series[0]!.values.flatMap((value, index) => value === 0 || value === null
        ? [{ name: value === null ? "缺失" : "零值", value: value === null ? "—" : "0",
          coord: horizontal ? [0, categories[index]] : [categories[index], 0] }] : [])
    : [];
  return {
    animation: false,
    ...axes,
    grid,
    legend: { show: spec.legend, data: series.map(item => item.label), type: "scroll", top: 2, right: 0,
      icon: "roundRect", itemWidth: 12, itemHeight: 8, itemGap: 14, textStyle: text, pageTextStyle: text,
      selectedMode: false },
    tooltip: { ...chartTooltip(colors), trigger: "axis", axisPointer: { type: "line", lineStyle: { color: colors.grid } },
      valueFormatter: (value: unknown) => typeof value === "number" ? String(value) + (spec.unit ? ` ${spec.unit}` : "") : "—" },
    media,
    series: series.map((item, index) => ({
      name: item.label, type: "bar",
      itemStyle: { color: seriesColors[index] },
      barMaxWidth: categories.length < 5 && !horizontal ? 52 : dense ? 16 : 27,
      barCategoryGap: dense ? "36%" : "43%",
      barGap: "16%",
      stack: stacked ? "bars" : undefined,
      stackStrategy: "samesign",
      data: item.values.map((value, point) => {
        if (value === null) return null;
        const negative = value < 0;
        const isSelected = selected?.category === point && (selected.series ?? 0) === index;
        const rounded = !stacked || !series.slice(index + 1).some(next => {
          const following = next.values[point];
          return following != null && (negative ? following < 0 : following > 0);
        });
        const radius = !rounded ? 0 : horizontal
          ? negative ? [5, 0, 0, 5] : [0, 5, 5, 0]
          : negative ? [0, 0, 5, 5] : [5, 5, 0, 0];
        const shade = single && negative ? alternative : primary;
        const fill = single && selected && !isSelected ? shade.quiet : shade.strong;
        // A narrow internal highlight leaves the zero baseline and exact bar extent intact.
        const material = single && !stacked && !colors.forcedColors && !dense && value !== 0
          ? { type: "linear", x: 0, y: 0, x2: horizontal ? 0 : 1, y2: horizontal ? 1 : 0,
            colorStops: [{offset: 0, color: fill}, {offset: .14, color: selected && !isSelected ? fill : shade.satin},
              {offset: .48, color: fill}, {offset: 1, color: fill}] }
          : fill;
        return { value,
          ...(annotate && value !== 0 ? {label: {
            show: true, position: negative ? "bottom" : "top", distance: 5,
            ...chartText(colors, isSelected ? primary.strong : colors.caption),
            fontWeight: isSelected ? 650 : 450, formatter: () => tick(value),
          }} : {}),
          itemStyle: { borderRadius: radius,
          color: single ? material : seriesColors[index],
          ...(isSelected && !single ? { borderColor: colors.ink, borderWidth: 2 } : {}),
        } };
      }),
      markLine: index === 0 ? { silent: true, animation: false, symbol: "none",
        label: { show: false }, lineStyle: { type: "solid", color: colors.caption, opacity: .58 },
        data: [horizontal ? { xAxis: 0 } : { yAxis: 0 }],
      } : undefined,
      markPoint: index === 0 && zeroData.length ? {
        silent: true, symbol: "circle", symbolSize: 1, itemStyle: { color: "transparent" },
        label: { show: true, position: horizontal ? "right" : "top", distance: 5,
          ...text, formatter: "{c}" }, data: zeroData,
      } : undefined,
    })),
  };
}
