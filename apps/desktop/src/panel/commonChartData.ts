import type { CommonData } from "../design-system/charts/CommonChart";
import type { buildChartData, ChartNode } from "./chartData";

type Data = ReturnType<typeof buildChartData>;

function distinctLabels(labels: string[]) {
  const known = new Set(labels);
  const found = new Set<string>();
  return labels.map(label => {
    if (!found.has(label)) { found.add(label); return label; }
    let i = 2;
    while (known.has(`${label}（${i}）`)) i++;
    const next = `${label}（${i}）`;
    known.add(next);
    return next;
  });
}

/** OpenUI's categorical datasets cannot encode arbitrary x distances or identify
 * a specific series in a multi-series row click. Keep those semantics in ECharts. */
export function commonChartData(node: ChartNode, data: Data): CommonData | null {
  if (data.mode === "slices" && (node.kind === "pie" || node.kind === "ring")) {
    const available = data.slices.filter(({ value }) => value !== null);
    const names = distinctLabels(available.map(({ name }) => name));
    return { kind: node.kind, rows: available.map(({ value }, i) => ({ label: names[i], value: value! })) };
  }
  if (node.kind === "scatter" && data.mode === "numeric") {
    const names = distinctLabels(data.points.map(s => s.label));
    return { kind: "scatter", sets: data.points.map(({ values }, i) => ({
      name: names[i], data: values.map(([x, y]) => ({ x, y })),
    })) };
  }
  if (node.kind !== "line" && node.kind !== "area" && node.kind !== "bar") return null;
  if (node.kind === "line" && node.stack) return null;
  if (data.mode !== "numeric" && data.mode !== "categorical") return null;
  const series = data.mode === "numeric" ? data.points : data.series;
  if (!series.length || new Set(series.map(({ label }) => label)).size !== series.length ||
      (node.select && series.length > 1)) return null;
  if (new Set(series.map(s => s.unit ?? node.y?.unit ?? "")).size > 1) return null;
  if (data.mode === "categorical" && data.series.some(s => s.kind && s.kind !== node.kind)) return null;
  let categoryKey = "_category";
  while (series.some(s => s.label === categoryKey)) categoryKey += "_";
  let categories = data.categories, values: (number | null)[][];
  if (data.mode === "numeric") {
    if (node.kind === "bar") return null;
    const xs = data.points[0].values.map(([x]) => x);
    const delta = xs[1] - xs[0];
    if (xs.length > 1 && (!(delta > 0) || xs.some((x, i) => Math.abs((x - xs[0]) - i * delta) > Math.abs(delta) * 1e-8))) return null;
    if (data.points.some(s => s.values.length !== xs.length || s.values.some(([x], i) => x !== xs[i]))) return null;
    categories = xs.map(String);
    values = data.points.map(s => s.values.map(([, y]) => y));
  } else {
    values = data.series.map(s => s.values);
  }
  if (!categories.length || new Set(categories).size !== categories.length ||
      !values.some(series => series.some(y => y != null))) return null;
  return { kind: node.kind, key: categoryKey, stacked: !!node.stack, horizontal: !!node.horizontal,
    rows: categories.map((label, index) => Object.fromEntries([
      [categoryKey, label], ...series.map(({ label }, column) => [label, values[column][index] ?? null]),
    ])) };
}
