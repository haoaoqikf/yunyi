import { describe, expect, it } from "vitest";
import { buildChartData, type ChartNode } from "./chartData";

function histogram(samples: number[], binCount: number) {
  const node: ChartNode = {
    type: "chart", kind: "histogram", x: { label: "样本" },
    series: [{ label: "频数", samples }], binCount,
  };
  return buildChartData(node, {}).bins.map(({ label, count }) => [label, count]);
}

describe("直方图精确分界", () => {
  it("极窄且相邻的浮点样本仍用不同的边界，并保持每个观察只计一次", () => {
    expect(histogram([0.9999999999999999, 1], 4)).toEqual([
      ["[0.9999999999999999, 0.999999999999999925)", 1],
      ["[0.999999999999999925, 0.99999999999999995)", 0],
      ["[0.99999999999999995, 0.999999999999999975)", 0],
      ["[0.999999999999999975, 1]", 1],
    ]);
  });

  it("负数在精确的循环分界两侧进入不同的组", () => {
    expect(histogram([-1, -0.6666667, -0.6666666666666666, 0], 3)).toEqual([
      ["[-1, -2/3)", 2], ["[-2/3, -1/3)", 1], ["[-1/3, 0]", 1],
    ]);
  });

  it("全部相同的精细读数只保留一个分组，不更改原值", () => {
    expect(histogram([0.3333333333333333, 0.3333333333333333], 3)).toEqual([
      ["0.3333333333333333", 2],
    ]);
  });
});
