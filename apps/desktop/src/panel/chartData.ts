import type { ChartTreeItem, PanelNode, PanelSequence, PanelSeries } from "../client";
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
  left?: string;
  right?: string;
  count: number;
}

interface Flow {
  source: string;
  target: string;
  value: number;
}

interface Hierarchy {
  id: string;
  name: string;
  value: number;
  children?: Hierarchy[];
}

export interface WaterfallStep {
  name: string;
  change: number;
  from: number;
  total: number;
}

interface ChartData {
  mode: "categorical" | "numeric" | "slices" | "histogram" | "heatmap" | "boxplot" | "funnel" | "waterfall" | "flow" | "tree";
  categories: string[];
  series: DataSeries[];
  points: (Pick<PanelSeries, "label" | "unit"> & { values: Point[] })[];
  slices: { name: string; value: Value }[];
  bins: Bin[];
  cells: Cell[];
  boxes: Box[];
  flow: Flow[];
  tree: Hierarchy[];
  treeReadout: { id: string; path: string; value: number }[];
  waterfall: WaterfallStep[];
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
  // Compare with exact decimal edges. A sample of 0.3 belongs in the
  // upper bin for [0.2, 0.4] split in two, regardless of IEEE-754 rounding.
  const { steps, scale } = amounts(samples);
  const min = steps.reduce((a, b) => a < b ? a : b);
  const max = steps.reduce((a, b) => a > b ? a : b);
  const size = BigInt(bins);
  const range = max - min;
  const counts = Array<number>(bins).fill(0);
  for (const sample of steps) {
    counts[Math.min(bins - 1, Number((sample - min) * size / range))]++;
  }
  const extraPrecision = 20;
  const edges = Array.from({ length: bins + 1 }, (_, i) => {
    const quotient = (min * size + range * BigInt(i)) * 10n ** BigInt(extraPrecision) / size;
    return Number(quotient.toString() + "e-" + (scale + extraPrecision));
  });
  // Some intervals are smaller than the closest representable number. Merge
  // adjacent visual bins with the same numeric edge, without losing samples.
  const visible = [{ edge: edges[0], count: 0 }];
  let carried = 0;
  for (let i = 0; i < counts.length; i++) {
    carried += counts[i];
    if (edges[i + 1] > visible.at(-1)!.edge) {
      visible.at(-1)!.count = carried;
      visible.push({ edge: edges[i + 1], count: 0 });
      carried = 0;
    }
  }
  visible[visible.length - 2].count += carried;
  const rounded = visible.map(({ edge }) => boundaryLabel(edge, false));
  const labels = new Set(rounded).size === rounded.length
    ? rounded : visible.map(({ edge }) => boundaryLabel(edge, true));
  return visible.slice(0, -1).map(({ count }, i) => {
    const left = labels[i];
    const right = labels[i + 1];
    return { label: `[${left}, ${right}${i === visible.length - 2 ? "]" : ")"}`, left, right, count };
  });
}

/** JS 双精度的最简十进制表示转成同一整数尺度，避免 0.1 + 0.2 的显示误差。 */
function amounts(values: number[]) {
  const coefficients = values.map((value) => {
    const [mantissa, rawExponent = "0"] = String(value).split("e");
    const [integer, fraction = ""] = mantissa.split(".");
    return { digits: BigInt(integer + fraction), scale: fraction.length - Number(rawExponent) };
  });
  const scale = Math.max(0, ...coefficients.map((item) => item.scale));
  const steps = coefficients.map(({ digits, scale: places }) => digits * 10n ** BigInt(scale - places));
  return { steps, scale, decode: (value: bigint) => Number(value + "e-" + scale) };
}

function hierarchy(nodes: ChartTreeItem[], prefix = ""): Hierarchy[] {
  return nodes.map((node, index) => {
    const id = prefix + index;
    const children = node.children ? hierarchy(node.children, id + "/") : undefined;
    const value = children ? (() => {
      const { steps, decode } = amounts(children.map((child) => child.value));
      return decode(steps.reduce((sum, contribution) => sum + contribution, 0n));
    })() : node.value ?? 0;
    return { id, name: node.label, value, children };
  });
}

function hierarchyReadout(tree: Hierarchy[], parent: string[] = []): ChartData["treeReadout"] {
  return tree.flatMap((node) => {
    const route = [...parent, node.name];
    return [{ id: node.id, path: route.join(" / "), value: node.value }, ...hierarchyReadout(node.children ?? [], route)];
  });
}

export function buildChartData(node: ChartNode, scope: Scope): ChartData {
  const empty: ChartData = {
    mode: "categorical", categories: [], series: [], points: [], slices: [], bins: [], cells: [], boxes: [], flow: [], tree: [], treeReadout: [], waterfall: [], truncated: false,
  };
  if (node.kind === "sankey" || node.kind === "relation") {
    const nodes = node.graphNodes ?? [];
    const flow = (node.series[0]?.links ?? []).map(([source, target, value]) => ({
      source: nodes[source], target: nodes[target], value,
    }));
    return { ...empty, mode: "flow", flow };
  }
  if (node.kind === "treemap") {
    const tree = hierarchy(node.series[0]?.tree ?? []);
    return { ...empty, mode: "tree", tree, treeReadout: hierarchyReadout(tree) };
  }
  if (node.kind === "waterfall") {
    const values = node.series[0]?.values;
    const categories = node.categories ?? [];
    if (!Array.isArray(values) || values.length !== categories.length || values.some((value) => value === null))
      return { ...empty, mode: "waterfall" };
    const { steps, decode } = amounts(values as number[]);
    let total = 0n;
    const waterfall = categories.map((name, index) => {
      const from = decode(total);
      total += steps[index];
      return { name, change: decode(steps[index]), from, total: decode(total) };
    });
    return { ...empty, mode: "waterfall", categories: node.categories ?? [], waterfall };
  }
  if (node.kind === "funnel") {
    const values = node.series[0]?.values;
    return { ...empty, mode: "funnel", slices: (node.categories ?? []).map((name, index) => ({
      name, value: Array.isArray(values) ? values[index] ?? null : null,
    })) };
  }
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
