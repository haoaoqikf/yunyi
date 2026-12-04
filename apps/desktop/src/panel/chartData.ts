import type { PanelNode, PanelSequence, PanelSeries } from "../client";
import { evaluate, type Scope } from "./expr";

export type ChartNode = Extract<PanelNode, { type: "chart" }>;
type Value = number | null;
type Point = [number, Value];
type Cell = [number, number, Value];
type Box = [number, number, number, number, number];
const MAX_POINTS = 120;

interface DataSeries {
  label: string;
  unit?: string;
  kind?: "line" | "bar";
  values: Value[];
}

interface Bin {
  label: string;
  count: number;
}

interface ChartData {
  mode: "categorical" | "numeric" | "slices" | "histogram" | "heatmap" | "boxplot";
  categories: string[];
  series: DataSeries[];
  points: (Pick<PanelSeries, "label" | "unit"> & { values: Point[] })[];
  slices: { name: string; value: Value }[];
  bins: Bin[];
  cells: Cell[];
  boxes: Box[];
  truncated: boolean;
}

function sequenceValues(sequence: PanelSequence, scope: Scope): Value[] {
  const end = evaluate(
    typeof sequence.to === "number" ? sequence.to : sequence.to.ast ?? sequence.to,
    scope,
  );
  if (typeof end !== "number" || !Number.isFinite(end)) return [];
  const values: Value[] = [];
  for (let index = 0; index <= MAX_POINTS; index++) {
    const x = sequence.from + index * sequence.step;
    if (sequence.step > 0 && x > end + 1e-9) break;
    if (sequence.step < 0 && x < end - 1e-9) break;
    const value = evaluate(sequence.ast, { ...scope, [sequence.each]: x });
    values.push(typeof value === "number" && Number.isFinite(value) ? value : null);
  }
  return values;
}

function boundaryLabel(value: number, exact: boolean) {
  if (exact || !value) return String(value);
  if (Math.abs(value) >= 10 ** 7 || Math.abs(value) < 10 ** -5) return value.toExponential(3);
  return Number(value.toPrecision(7)).toLocaleString("zh-CN", { maximumSignificantDigits: 7 });
}

function histogram(samples: number[], binCount?: number): Bin[] {
  if (!samples.length) return [];
  const low = Math.min(...samples);
  const high = Math.max(...samples);
  if (low === high) return [{ label: boundaryLabel(low, false), count: samples.length }];
  const bins = binCount ?? Math.min(20, Math.max(2, Math.ceil(Math.sqrt(samples.length))));
  const edges = Array.from({ length: bins + 1 }, (_, i) => {
    const position = i / bins;
    return low * (1 - position) + high * position;
  });
  // 相邻表示值过近时去除重复边界，最后一箱始终包含最大样本。
  const uniqueEdges = edges.filter((value, i) => i === 0 || value > edges[i - 1]);
  const counts = Array.from({ length: uniqueEdges.length - 1 }, () => 0);
  for (const sample of samples) {
    const next = uniqueEdges.findIndex((edge, i) => i > 0 && sample < edge);
    counts[next === -1 ? counts.length - 1 : next - 1]++;
  }
  return counts.map((count, i) => {
    const first = boundaryLabel(uniqueEdges[i], false);
    const last = boundaryLabel(uniqueEdges[i + 1], false);
    const equal = first === last;
    const left = equal ? boundaryLabel(uniqueEdges[i], true) : first;
    const right = equal ? boundaryLabel(uniqueEdges[i + 1], true) : last;
    return { label: `[${left}, ${right}${i === counts.length - 1 ? "]" : ")"}`, count };
  });
}

export function buildChartData(node: ChartNode, scope: Scope): ChartData {
  const empty: ChartData = {
    mode: "categorical", categories: [], series: [], points: [], slices: [], bins: [], cells: [], boxes: [], truncated: false,
  };
  if (node.kind === "boxplot") {
    return { ...empty, mode: "boxplot", boxes: node.series[0]?.boxes ?? [], categories: node.categories ?? [] };
  }
  if (node.kind === "histogram") {
    const bins = histogram(node.series[0]?.samples ?? [], node.binCount);
    return { ...empty, mode: "histogram", bins };
  }
  if (node.kind === "heatmap") {
    return { ...empty, mode: "heatmap", cells: node.series[0]?.cells ?? [] };
  }
  if (node.kind === "pie" || node.kind === "ring") {
    const values = node.series[0]?.values;
    return { ...empty, mode: "slices", slices: (node.categories ?? []).map((name, i) => ({
      name, value: Array.isArray(values) ? values[i] ?? null : null,
    })) };
  }
  if (node.series.some(({ points }) => !!points) || node.kind === "scatter") {
    return { ...empty, mode: "numeric", points: node.series.map((series) => ({
      label: series.label, unit: series.unit, values: series.points ?? [],
    })) };
  }
  const sequences = node.series.filter(
    (series): series is PanelSeries & { values: PanelSequence } =>
      !!series.values && !Array.isArray(series.values),
  );
  if (sequences.length) {
    const first = sequences[0].values;
    const samples = sequenceValues(first, scope);
    const length = Math.min(MAX_POINTS, samples.length);
    // 声明式数列来自同一 x 值域，保留实际横坐标而非按字符串排序。
    if (node.kind === "line" || node.kind === "area") {
      return { ...empty, mode: "numeric", truncated: samples.length > MAX_POINTS,
        points: sequences.map((item, index) => ({
          label: item.label,
          unit: item.unit,
          values: (index === 0 ? samples : sequenceValues(item.values, scope)).slice(0, length)
            .map((value, i) => [first.from + i * first.step, value]),
        })),
      };
    }
    return {
      ...empty,
      categories: samples.slice(0, length).map((_, index) => boundaryLabel(first.from + index * first.step, false)),
      series: sequences.map((item, index) => ({
        label: item.label,
        unit: item.unit,
        values: (index === 0 ? samples : sequenceValues(item.values, scope)).slice(0, length),
      })),
      truncated: samples.length > MAX_POINTS,
    };
  }
  return { ...empty, categories: node.categories ?? [], series: node.series.map((series) => ({
    label: series.label,
    unit: series.unit,
    kind: series.kind,
    values: Array.isArray(series.values) ? series.values : [],
  })) };
}
