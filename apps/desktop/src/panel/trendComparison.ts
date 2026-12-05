import type { TrendSample } from "../design-system/charts/TrendComparison";
import type { buildChartData, ChartNode } from "./chartData";

type Data = ReturnType<typeof buildChartData>;

const asYear = (name: string) => {
  const match = /^\s*(?:第\s*)?(\d+)\s*(?:年)?\s*$/.exec(name);
  return match ? Number(match[1]) : null;
};

/** 数据不齐、存在断点或差额会反转时，仍用通用图表，不自动生成洞察。 */
export function comparisonFrom(node: ChartNode, data: Data) {
  if (node.kind !== "line" || node.stack || data.truncated || node.series.length !== 2 ||
      ![node.x.label, node.x.unit, ...data.categories.slice(0, 1)].some((v) => v?.includes("年"))) return null;
  const source = data.mode === "numeric" ? data.points : data.mode === "categorical" ? data.series : [];
  if (source.length !== 2 || (data.mode === "categorical" && data.series.some(s => s.values.length !== data.categories.length))) return null;
  const units = source.map(s => s.unit ?? node.y?.unit);
  if (!units[0] || units[0] !== units[1]) return null;
  const series = data.mode === "numeric" ? data.points.map(s => s.values) :
    data.series.map(s => s.values.map((v, i) => [asYear(data.categories[i] ?? ""), v] as const));
  const [a, b] = series;
  if (!a || !b || a.length < 3 || a.length !== b.length || a[0]?.[0] !== 0) return null;
  const end = a.at(-1)![0];
  if (end === null || !Number.isSafeInteger(end) || end < 2) return null;
  const highIndex = (a.at(-1)![1] ?? 0) >= (b.at(-1)![1] ?? 0) ? 0 : 1;
  const samples: TrendSample[] = [];
  for (let i = 0; i < a.length; i++) {
    const [year, left] = a[i];
    const [otherYear, right] = b[i];
    if (year === null || !Number.isSafeInteger(year) || year !== otherYear ||
        (i > 0 && year !== i * (a[1][0] ?? 0)) || left == null || right == null ||
        !Number.isFinite(left) || !Number.isFinite(right) || left < 0 || right < 0) return null;
    samples.push({ year, primary: highIndex === 0 ? left : right, secondary: highIndex === 0 ? right : left });
  }
  const half = samples.findIndex(s => s.year === Math.floor(end / 2));
  if ((a[1][0] ?? 0) <= 0 || half < 1 || Math.abs(samples[0].primary - samples[0].secondary) > 1e-8) return null;
  if (Math.max(...samples.map(s => Math.max(s.primary, s.secondary))) > 1e12) return null;
  let prior = 0;
  for (const {primary, secondary} of samples) {
    const gap = primary - secondary;
    if (gap + 1e-8 < prior) return null;
    prior = gap;
  }
  if (!(prior >= .05)) return null;
  return { samples, half, unit: units[0], primary: source[highIndex].label, secondary: source[1-highIndex].label, highIndex };
}
