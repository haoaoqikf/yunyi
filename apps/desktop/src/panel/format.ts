/** 面板数值格式化：只允许几种固定样式，避免出现格式 DSL。 */

import type { PanelFormat } from "../client";

const MISSING = "—";

export function formatValue(value: unknown, format?: PanelFormat): string {
  if (value === null || value === undefined) return MISSING;
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  const style = format?.style ?? "number";
  const digits = format?.digits;
  let text: string;
  if (style === "percent") {
    text = new Intl.NumberFormat("zh-CN", {
      style: "percent",
      minimumFractionDigits: digits ?? 0,
      maximumFractionDigits: digits ?? 1,
    }).format(value);
  } else if (style === "currency") {
    text = new Intl.NumberFormat("zh-CN", {
      style: "currency",
      currency: "CNY",
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: digits ?? 0,
      maximumFractionDigits: digits ?? 0,
    }).format(value);
  } else if (style === "compact") {
    text = new Intl.NumberFormat("zh-CN", {
      notation: "compact",
      maximumFractionDigits: digits ?? 1,
    }).format(value);
  } else {
    text = new Intl.NumberFormat("zh-CN", {
      maximumFractionDigits: digits ?? (Number.isInteger(value) ? 0 : 2),
    }).format(value);
  }
  return (format?.prefix ?? "") + text + (format?.suffix ?? "");
}

export function humanNumber(value: number): string {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(value);
}
