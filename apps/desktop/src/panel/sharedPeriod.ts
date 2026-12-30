import type { Panel } from "../contracts/panel";
import { createContext } from "react";

export type PeriodView = { year?: string; years?: number; quarters?: number };
export const SharedPeriodContext = createContext<{ year?: string; pick: (year: string) => void } | null>(null);

export const canonicalYear = (label: string) => /^\d{4}年?$/.test(label) ? label.slice(0, 4) : undefined;

export function linkedPeriods(parts: readonly Panel[]) {
  const groups = new Map<string, Panel[]>();
  for (const part of parts) {
    const chart = part.layout;
    if (!part.period_binding || chart.type !== "chart" || !["bar", "line"].includes(chart.kind) ||
        !chart.categories?.length || !chart.categories.every(canonicalYear) ||
        new Set(chart.categories.map(canonicalYear)).size !== chart.categories.length ||
        chart.series.length !== 1 || !Array.isArray(chart.series[0]?.values)
        || chart.series[0].values.length !== chart.categories.length) continue;
    const group = groups.get(part.period_binding) ?? [];
    group.push(part);
    groups.set(part.period_binding, group);
  }
  // Version one updates a single unambiguous set, never two independent data sources.
  const linked = [...groups.values()].filter(group => group.length > 1);
  if (linked.length !== 1) return null;
  const group = linked[0]!;
  const years = [...new Set(group.flatMap(part => part.layout.type === "chart"
    ? part.layout.categories!.map(label => canonicalYear(label)!) : []))].sort();
  return { group, years };
}

export function referencesSelectedPeriod(text: string) {
  return /(?:我[刚所]?选[中定]?的|刚[才刚]?选[中定]?的|当前选[中定]?的|(?:当前|这个|这组|所选|上面的)(?:时段|时间范围|年份|年度|区间|范围|季度)|(?:这一|这几|那一|那几)年)/.test(text);
}

const number: Record<string, number> = {一:1, 二:2, 两:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9, 十:10};
export function linkedRangeCommand(text: string): number | undefined {
  const cleaned = text.trim().replace(/[。！!]+$/, "");
  if (/^(?:请)?(?:显示|查看|恢复|看)(?:全部|所有)年份$/.test(cleaned)) return 0;
  const hit = /^(?:请)?(?:把(?:图表|这组图))?(?:只|仅)(?:看|显示|保留)(?:最近|近)([一二两三四五六七八九十]|[1-9]|1[0-9]|2[0-4])年$/.exec(cleaned);
  return hit ? number[hit[1]!] ?? Number(hit[1]) : undefined;
}

const quarterStamp = (label: string) => {
  const matched = /^(?:FY\s*)?(\d{4})\s*(?:年\s*)?(?:Q\s*([1-4])|第?([1-4])季度)$/i.exec(label.trim());
  return matched ? Number(matched[1]) * 4 + Number(matched[2] ?? matched[3]) : undefined;
};

export function quarterRangeCommand(text: string) {
  const cleaned = text.trim().replace(/[。！!]+$/, "");
  if (/^(?:请)?(?:显示|查看|恢复|看)(?:全部|所有)季度$/.test(cleaned)) return 0;
  const hit = /^(?:请)?(?:把(?:图表|这组图))?(?:只|仅)(?:看|显示|保留)(?:最近|近)([一二两三四五六七八九十]|[1-9]|1[0-9]|2[0-4])(?:个季度|季度|季)$/.exec(cleaned);
  return hit ? number[hit[1]!] ?? Number(hit[1]) : undefined;
}

export function canFilterQuarters(parts: readonly Panel[], plan?: readonly string[]) {
  if (!plan || plan.length < 3) return false;
  let categories: string[] | undefined;
  let matched = 0;
  for (const title of plan) {
    const matches = parts.filter(value => value.title === title);
    if (matches.length > 1) return false;
    const part = matches[0];
    if (!part) continue; // A missing planned chart stays missing.
    const node = part.layout;
    if (node.type !== "chart" || !["bar", "line", "area"].includes(node.kind)
      || (part.state && Object.keys(part.state).length > 0) || !node.categories?.length
      || !node.series.every(line => Array.isArray(line.values) && line.values.length === node.categories!.length)) return false;
    if (!categories) {
      categories = node.categories;
      const stamps = categories.map(quarterStamp);
      const fiscal = /^FY\s*/i.test(categories[0]!);
      if (stamps.some((value, index) => value === undefined || fiscal !== /^FY\s*/i.test(categories![index]!)
        || (index > 0 && value <= stamps[index-1]!))) return false;
    } else if (node.categories.length !== categories.length || !node.categories.every((label, index) => label === categories![index])) {
      return false;
    }
    matched++;
  }
  return matched >= 2;
}

export function cropChartQuarters(part: Panel, count: number): Panel {
  const node = part.layout;
  if (node.type !== "chart" || !node.categories?.length) return part;
  const stamps = node.categories.map(quarterStamp);
  const last = stamps.at(-1);
  if (last === undefined || stamps.some((value,index) =>
    value === undefined || (index > 0 && value <= stamps[index-1]!))) return part;
  const start = stamps.findIndex(value => value! > last - count);
  if (start <= 0) return part;
  return {...part, layout:{...node, categories:node.categories.slice(start), series:node.series.map(line => ({
    ...line, values:Array.isArray(line.values) ? line.values.slice(start) : line.values,
  }))}};
}
