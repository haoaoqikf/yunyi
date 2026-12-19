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

describe("矩形树图层级小计", () => {
  it("同一批叶子改变层级与顺序，不会丢掉可精确表示的总额", () => {
    const large = { label: "主体", value: 9_000_000_000_000_000 };
    const first = { label: "补差甲", value: 0.5 };
    const second = { label: "补差乙", value: 0.5 };
    const node: ChartNode = {
      type: "chart", kind: "treemap", x: { label: "账户" },
      series: [{ label: "金额", tree: [
        { label: "扁平总计", children: [large, first, second] },
        { label: "分层总计", children: [{ label: "小计", children: [large, first] }, second] },
        { label: "重排总计", children: [first, { label: "小计", children: [second, large] }] },
      ] }],
    };
    const data = buildChartData(node, {});
    const expected = 9_000_000_000_000_001;
    expect(data.tree[0].value).toBe(expected);
    expect(data.tree.map(node => node.value)).toEqual([expected, expected, expected]);
    expect(data.treeReadout.find(row => row.path === "分层总计")?.value).toBe(expected);
    expect(data.treeReadout.find(row => row.path === "分层总计 / 小计 / 补差甲")?.value).toBe(0.5);
  });
});

function sequence(kind: "line" | "bar", from: number, to: number, step: number) {
  const node: ChartNode = {
    type: "chart", kind, x: { label: "横轴" },
    series: [{ label: "观测", values: { from, to, step, each:"x", expr:"x", ast:["v","x"] } }],
  };
  return buildChartData(node, {});
}

describe("声明式图表采样", () => {
  it("窄区间在真实终点结束，双向采样保留精确端点", () => {
    expect(sequence("line", 0, 2e-10, 1e-10).points[0].values).toEqual([[0,0],[1e-10,1e-10],[2e-10,2e-10]]);
    expect(sequence("line", .3, .1, -.1).points[0].values).toEqual([[.3,.3],[.2,.2],[.1,.1]]);
    expect(sequence("line", .1, .3, .1).points[0].values).toEqual([[.1,.1],[.2,.2],[.3,.3]]);
  });

  it("柱状图的横轴在简写发生碰撞时保留不同的真实坐标", () => {
    expect(sequence("bar", 1.00000001, 1.00000003, .00000001).categories)
      .toEqual(["1.00000001", "1.00000002", "1.00000003"]);
  });
});
