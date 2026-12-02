import { describe, expect, it } from "vitest";
import cases from "@yunyi/protocol/expressions";
import { evaluate } from "../src/panel/expr";
import { formatValue } from "../src/panel/format";

describe("面板表达式与格式", () => {
  it("与核心共享的 fixture 一致", () => {
    for (const item of cases.cases) {
      const value = evaluate(item.ast, item.bindings);
      if (item.expected === null) {
        expect(value).toBeNull();
      } else {
        expect(typeof value).toBe("number");
        expect(value as number).toBeCloseTo(item.expected, 9);
      }
    }
  });

  it("缺失与非法输入显示破折号", () => {
    expect(evaluate(["v", "missing"], {})).toBeNull();
    expect(evaluate(["call", "sqrt", [["neg", 1]]], {})).toBeNull();
    expect(evaluate(["bogus", 1, 2], {})).toBeNull();
    expect(formatValue(null)).toBe("—");
    expect(formatValue(Number.NaN)).toBe("—");
  });

  it("按样式格式化", () => {
    expect(formatValue(0.08, { style: "percent", digits: 1 })).toBe("8.0%");
    expect(formatValue(1200000, { style: "currency", digits: 0 })).toBe("¥1,200,000");
    expect(formatValue(1200000, { style: "compact" })).toContain("万");
    expect(formatValue(true)).toBe("是");
  });
});
