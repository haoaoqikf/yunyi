import { writeClipboard } from "../clipboard";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../design-system/components/Tabs";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { use } from "echarts/core";
import { BarChart, BoxplotChart, GraphChart, HeatmapChart, LineChart, PieChart, SankeyChart, ScatterChart, TreemapChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, MarkPointComponent, TooltipComponent } from "echarts/components";
import { LabelLayout } from "echarts/features";
import { barOptions } from "../design-system/charts/barOptions";
import { hasLongBarLabels } from "../design-system/charts/horizontalBarLabels";
import { chartColorPicker, chartHeatPalette } from "../design-system/charts/chartAppearance";
import { ChartView } from "../design-system/charts/ChartView";
import { TrendComparison } from "../design-system/charts/TrendComparison";
import { CommonChart } from "../design-system/charts/CommonChart";
import AnnualTrendChart from "../design-system/charts/AnnualTrendChart";
import { CircularComposition, CircularLegend, PiePlot, RingFocus, ringFocus } from "../design-system/charts/CircularChart";
import { commonChartData, distinctLabels } from "./commonChartData";
import { comparisonFrom } from "./trendComparison";
import { useChartColors, type ChartColors } from "../design-system/charts/theme";
import { Button } from "../design-system/components/Button";
import { buildChartData, type ChartNode } from "./chartData";
import { FigureActions, FigureAnnotationContext, FigureInsight, FigureTitleContext, FigurePreviewContext, SharedFigureLegendContext, SharedFigureScaleContext, SharedFigureSeriesContext } from "./figureActions";
import { useChartReadout, usePanel } from "./runtime";
import { useSelection } from "./selection";
import { canonicalYear, SharedPeriodContext } from "./sharedPeriod";
import { labels, type Data, type Point, axisTitle, chartNumber, displayValue, valueUnit, axisNames, hasCartesianFooter, legendBelowPlot, SMALL_MATRIX_CELLS, heatScale } from "./chartPresentation";
import { pointKey, readChart, describeChoice } from "./chartReadout";
import { makeOptions } from "./chartOptions";

use([
  LineChart, BarChart, BoxplotChart, HeatmapChart, PieChart,
  SankeyChart, ScatterChart, GraphChart, TreemapChart,
  GridComponent, LegendComponent, MarkLineComponent, MarkPointComponent, TooltipComponent, LabelLayout,
]);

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
