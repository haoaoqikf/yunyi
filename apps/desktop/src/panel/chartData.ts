import type { ChartTreeItem, PanelNode, PanelSequence, PanelSeries } from "../contracts/panel";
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

function sequenceCoordinates(sequence: PanelSequence, scope: Scope): number[] {
  const end = evaluate(
    typeof sequence.to === "number" ? sequence.to : sequence.to.ast ?? sequence.to,
    scope,
  );
  if (typeof end !== "number" || !Number.isFinite(end) || sequence.step === 0) return [];
  // Use the actual decimal bounds; a fixed absolute epsilon extends a tiny
  // requested interval by many extra points and can trigger false truncation.
  const { steps: [start, stop, step], decode } = amounts([sequence.from, end, sequence.step]);
  const values: number[] = [];
  for (let index = 0, x = start; index <= MAX_POINTS; index++, x += step) {
    if (step > 0n ? x > stop : x < stop) break;
    values.push(decode(x));
  }
  return values;
}

function evaluateSequenceAt(sequence: PanelSequence, scope: Scope, coordinate: number): Value {
  const value = evaluate(sequence.ast, { ...scope, [sequence.each]: coordinate });
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function sequenceLabel(value: number) {
  if (!value) return String(value);
  if (Math.abs(value) >= 10 ** 7 || Math.abs(value) < 10 ** -5) return value.toExponential(3);
  return Number(value.toPrecision(7)).toLocaleString("zh-CN", { maximumSignificantDigits: 7 });
}

function decimalEdge(value: bigint, scale: number): string {
  if (!value) return "0";
  const sign = value < 0 ? "-" : "";
  const digits = (value < 0 ? -value : value).toString();
  const exponent = digits.length - scale - 1;
  const significant = digits.replace(/0+$/, "");
  if (exponent >= 7 || exponent < -5) {
    const mantissa = significant[0] + (significant.length > 1 ? "." + significant.slice(1) : "");
    return sign + mantissa + "e" + (exponent >= 0 ? "+" : "") + exponent;
  }
  const point = exponent + 1;
  if (point <= 0) return sign + "0." + "0".repeat(-point) + significant;
  if (point >= significant.length) return sign + significant.padEnd(point, "0");
  return sign + significant.slice(0, point) + "." + significant.slice(point);
}

function rationalBoundaryLabel(numerator: bigint, denominator: bigint, scale: number): string {
  let a = numerator < 0 ? -numerator : numerator;
  let b = denominator;
  while (b) [a, b] = [b, a % b];
  numerator /= a;
  denominator /= a;

  let remainder = denominator;
  while (remainder % 2n === 0n) remainder /= 2n;
  while (remainder % 5n === 0n) remainder /= 5n;
  // A decimal approximation can appear to exclude a real sample already in
  // the bin. Show a fraction rather than implying that a rounded edge is exact.
  if (remainder !== 1n) return decimalEdge(numerator, scale) + "/" + denominator;

  let multiplier = 1n;
  while (multiplier % denominator !== 0n) {
    multiplier *= 10n;
    scale++;
  }
  return decimalEdge(numerator * multiplier / denominator, scale);
}

function histogram(samples: number[], binCount?: number): Bin[] {
  if (!samples.length) return [];
  const low = Math.min(...samples);
  const high = Math.max(...samples);
  if (low === high) return [{ label: String(low), count: samples.length }];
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
  const labels = Array.from({ length: bins + 1 }, (_, i) =>
    rationalBoundaryLabel(min * size + range * BigInt(i), size, scale));
  return counts.map((count, i) => {
    const left = labels[i];
    const right = labels[i + 1];
    return { label: `[${left}, ${right}${i === counts.length - 1 ? "]" : ")"}`, left, right, count };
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

function hierarchy(nodes: ChartTreeItem[]): Hierarchy[] {
  function leafValues(list: ChartTreeItem[]): number[] {
    return list.flatMap(node => node.children ? leafValues(node.children) : [node.value ?? 0]);
  }

  // Keep all subtotals in the same exact decimal scale. A rounded value for
  // rendering one group must not become an input to the next group's total.
  const { steps, decode } = amounts(leafValues(nodes));
  let leaf = 0;
  function visit(list: ChartTreeItem[], prefix: string): { node: Hierarchy; total: bigint }[] {
    return list.map((item, index) => {
      const id = prefix + index;
      const children = item.children ? visit(item.children, id + "/") : undefined;
      const total = children ? children.reduce((sum, child) => sum + child.total, 0n) : steps[leaf++];
      return {
        total,
        node: { id, name: item.label, value: decode(total), children: children?.map(child => child.node) },
      };
    });
  }

  return visit(nodes, "").map(item => item.node);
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
    const samples = sequenceCoordinates(sequences[0].values, scope);
    const coordinates = samples.slice(0, MAX_POINTS);
    const truncated = samples.length > MAX_POINTS;
    // 声明式数列来自同一 x 值域，保留实际横坐标而非按字符串排序。
    if (node.kind === "line" || node.kind === "area") {
      return { ...empty, mode: "numeric", truncated,
        points: sequences.map((item) => ({
          label: item.label,
          unit: item.unit,
          values: coordinates.map((x) => [x, evaluateSequenceAt(item.values, scope, x)]),
        })),
      };
    }
    const shortLabels = coordinates.map(sequenceLabel);
    const categories = new Set(shortLabels).size < shortLabels.length
      ? coordinates.map(String) : shortLabels;
    return {
      ...empty, categories, truncated,
      series: sequences.map((item) => ({
        label: item.label,
        unit: item.unit,
        values: coordinates.map((x) => evaluateSequenceAt(item.values, scope, x)),
      })),
    };
  }
  return { ...empty, categories: node.categories ?? [], series: node.series.map((series) => ({
    label: series.label,
    unit: series.unit,
    kind: series.kind,
    values: Array.isArray(series.values) ? series.values : [],
  })) };
}
