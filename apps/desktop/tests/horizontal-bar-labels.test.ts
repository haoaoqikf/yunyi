import { expect, it } from "vitest";
import { hasLongBarLabels, horizontalBarLabels } from "../src/design-system/charts/horizontalBarLabels";

const channels = ["华东地区线上零售渠道","华北地区线下门店渠道","西南地区企业团购渠道",
  "华南地区跨境电商渠道","东北地区社区配送渠道","西北地区合作伙伴渠道"];

it("wraps long categories at a constrained drawing width and fits them on one line in the preview", () => {
  const narrow = horizontalBarLabels(channels, 272, 13);
  const wide = horizontalBarLabels(channels, 900, 13);
  expect(narrow.gutter).toBeLessThanOrEqual(272 * .44);
  expect(wide.gutter).toBeGreaterThan(narrow.gutter);
  for (const name of channels) {
    expect(narrow.formatter(name)).toContain("\n");
    expect(narrow.formatter(name).replaceAll("\n","")).toBe(name);
    expect(wide.formatter(name)).toBe(name);
  }
});

it("spends little space on short labels and only abbreviates extreme axis displays", () => {
  const short = ["甲","乙","丙","Q1"];
  const sizing = horizontalBarLabels(short, 300, 13);
  expect(hasLongBarLabels(short)).toBe(false);
  expect(hasLongBarLabels(channels)).toBe(true);
  expect(sizing.gutter).toBeLessThan(45);
  expect(short.map(sizing.formatter)).toEqual(short);
  const token = "非常长的分类名称".repeat(12);
  const result = horizontalBarLabels([token], 160, 13).formatter(token);
  expect(result.split("\n")).toHaveLength(2);
  expect(result).toMatch(/…$/);
});
