import { type ChartNode } from "./chartData";
import { type Data, type Point, boxDimensions, axisTitle, chartNumber, displayValue, valueUnit, SMALL_MATRIX_CELLS, heatKey } from "./chartPresentation";

type Choice = { label: string; series?: string };
export function pointKey(point: Point) {
  const data = point.data;
  const id = point.key ?? (data && typeof data === "object" && "id" in data && typeof data.id === "string" ? data.id : undefined);
  return id ? JSON.stringify([id])
    : JSON.stringify([point.dataIndex, point.seriesIndex ?? 0, point.dimension, point.dataType === "node" ? "node" : undefined]);
}
type TableRow = { labels: string[]; values: { value: number | null; point?: Point }[] };

export function readChart(node: ChartNode, data: Data) {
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

export function describeChoice(node: ChartNode, data: Data, clicked: Point): Choice | null {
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
