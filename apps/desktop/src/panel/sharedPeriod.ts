import { createContext } from "react";
import type { Panel } from "../client";

export type PeriodView = { year?: string; years?: number };
export const SharedPeriodContext = createContext<{ year?: string; pick: (year: string) => void } | null>(null);

export const canonicalYear = (label: string) => /^\d{4}年?$/.test(label) ? label.slice(0, 4) : undefined;

export function linkedPeriods(parts: readonly Panel[]) {
  const groups = new Map<string, Panel[]>();
  for (const part of parts) {
    const chart = part.layout;
    if (!part.period_binding || chart.type !== "chart" || !["bar", "line"].includes(chart.kind) ||
        !chart.categories?.length || !chart.categories.every(canonicalYear) ||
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

const number: Record<string, number> = {一:1, 二:2, 两:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9, 十:10};
export function linkedRangeCommand(text: string): number | undefined {
  const cleaned = text.trim().replace(/[。！!]+$/, "");
  if (/^(?:请)?(?:显示|查看|恢复|看)(?:全部|所有)年份$/.test(cleaned)) return 0;
  const hit = /^(?:请)?(?:把(?:图表|这组图))?(?:只|仅)(?:看|显示|保留)(?:最近|近)([一二两三四五六七八九十]|[1-9]|1[0-9]|2[0-4])年$/.exec(cleaned);
  return hit ? number[hit[1]!] ?? Number(hit[1]) : undefined;
}
