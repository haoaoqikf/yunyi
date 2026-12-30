import type { Panel } from "../contracts/panel";
import { describe, expect, it } from "vitest";
import { canFilterQuarters, canonicalYear, cropChartQuarters, linkedPeriods, linkedRangeCommand, quarterRangeCommand } from "./sharedPeriod";

const panel = (title: string, binding?: string, categories = ["2022", "2023"]): Panel => ({
  type: "panel", title, state: [], computed: [], period_binding: binding,
  layout: {type: "chart",kind: "line", x:{label:"年份"},categories,series:[{label:title,values:[4,8]}]},
});
describe("共享年份联动", () => {
  it("only links explicitly bound annual charts and unifies different period windows", () => {
    const a = panel("总量", "123", ["2021", "2022年"]);
    const b = panel("同比", "123");
    const c = panel("无关", "456");
    expect(linkedPeriods([a,b,c])).toEqual({group:[a,b],years:["2021","2022","2023"]});
    expect(linkedPeriods([a,c,panel("同年份，不同数据")])).toBeNull();
    expect(linkedPeriods([a,b,c,panel("不同数据二", "456")])).toBeNull();
    expect(canonicalYear("2022 年财报")).toBeUndefined();
  });
  it("accepts exact scoped range commands without swallowing new requests", () => {
    expect(linkedRangeCommand("只看最近三年。")).toBe(3);
    expect(linkedRangeCommand("查看全部年份")).toBe(0);
    expect(linkedRangeCommand("只看最近三年，再发给我")).toBeUndefined();
    expect(linkedRangeCommand("查询最近三年")).toBeUndefined();
  });
});

describe("只调整多图季度视图", () => {
  const periods = ["FY2023 Q4", "FY2024 Q2", "FY2024 Q4"];
  const chart = (title: string, values: (number | null)[], categories = periods): Panel => ({
    type: "panel", title, state: [], computed: [],
    layout: {type:"chart", kind:"line", x:{label:"季度"}, categories, series:[{label:title, values}]},
  });
  it("limits the calendar window, retains gaps and raw zero, and does not mutate the source", () => {
    const a = chart("营收", [10, null, 0]);
    const b = chart("利润", [4, 5, 6]);
    const c = chart("现金", [7, 8, 9]);
    expect(canFilterQuarters([a,b,c], ["营收","利润","现金"])).toBe(true);
    const cropped = cropChartQuarters(a, 4);
    expect(cropped.layout).toMatchObject({categories:periods.slice(1),series:[{values:[null,0]}]});
    expect(a.layout).toMatchObject({categories:periods,series:[{values:[10,null,0]}]});
  });
  it("does not catch mixed tasks, different axes or ambiguous quarter labels", () => {
    expect(quarterRangeCommand("只看最近四季")).toBe(4);
    expect(quarterRangeCommand("恢复全部季度")).toBe(0);
    expect(quarterRangeCommand("只看最近四季，再把报表发给我")).toBeUndefined();
    expect(canFilterQuarters([chart("a",[1,2,3]), chart("b",[4,5,6], [...periods].reverse())], ["a","b","c"])).toBe(false);
    expect(canFilterQuarters([chart("a",[1,2,3]), chart("b",[4,5,6])], ["a","b"])).toBe(false);
    const duplicate = chart("a",[1,2,3]);
    expect(canFilterQuarters([duplicate,duplicate,chart("b",[4,5,6])],["a","b","c"])).toBe(false);
    const mixed = chart("不同轴",[1,2,3],["2023","2024Q3","2024Q4"]);
    expect(cropChartQuarters(mixed,2)).toBe(mixed);
  });
});
