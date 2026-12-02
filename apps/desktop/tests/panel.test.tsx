// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Panel, PanelNode } from "../src/client";
import { PanelCard } from "../src/Panel";
import { PanelFocusContext } from "../src/panel/focus";

const plot = vi.hoisted(() => ({
  setOption: vi.fn(),
  on: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock("echarts/core", () => ({ use: vi.fn(), init: () => plot }));
vi.mock("echarts/charts", () => ({
  BarChart: {},
  LineChart: {},
  PieChart: {},
  ScatterChart: {},
}));
vi.mock("echarts/components", () => ({
  GridComponent: {},
  LegendComponent: {},
  TooltipComponent: {},
}));
vi.mock("echarts/renderers", () => ({ CanvasRenderer: {} }));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  },
);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const panel: Panel = {
  type: "panel",
  title: "复利估算",
  note: "月末投入、按月复利估算。",
  state: [
    {
      name: "monthly",
      kind: "number",
      label: "每月投入",
      default: 5000,
      min: 0,
      max: 100000,
      step: 100,
      unit: "元",
      format: { style: "currency", digits: 0 },
    },
    { name: "years", kind: "number", label: "年限", default: 20, min: 1, max: 50, step: 1 },
    {
      name: "rate",
      kind: "number",
      label: "年化收益率",
      default: 0.08,
      min: 0,
      max: 0.3,
      step: 0.005,
      format: { style: "percent", digits: 1 },
    },
    { name: "reinvest", kind: "boolean", label: "收益再投入", default: true },
    {
      name: "term",
      kind: "select",
      label: "档位",
      default: 2,
      options: [
        { value: 1, label: "一档" },
        { value: 2, label: "二档" },
      ],
    },
  ],
  computed: [
    { name: "months", expr: "years * 12", ast: ["*", ["v", "years"], 12] },
    {
      name: "principal",
      expr: "monthly * months",
      ast: ["*", ["v", "monthly"], ["v", "months"]],
    },
  ],
  layout: {
    type: "vstack",
    children: [
      {
        type: "metric",
        label: "累计本金",
        value: { expr: "principal", ast: ["v", "principal"] },
        format: { style: "currency", digits: 0 },
        tone: "hero",
      },
      { type: "slider", bind: "monthly" },
      { type: "slider", bind: "rate" },
      { type: "number", bind: "years" },
      { type: "toggle", bind: "reinvest" },
      {
        type: "table",
        title: "明细",
        columns: ["项目", "数值"],
        rows: [
          ["月数", "240"],
          ["年数", "20"],
        ],
        select: "row",
      },
      { type: "timeline", items: [{ label: "开始" }, { label: "结束" }], select: "item" },
      { type: "text", text: "说明", tone: "muted" },
    ],
  },
};

it("渲染面板外壳、指标与脚注", () => {
  render(<PanelCard part={panel} />);
  const card = screen.getByRole("region", { name: "复利估算" });
  expect(card).toBeTruthy();
  expect(screen.getByText("累计本金")).toBeTruthy();
  expect(screen.getByText("¥1,200,000")).toBeTruthy();
  expect(screen.getByText("月末投入、按月复利估算。")).toBeTruthy();
  expect(screen.getByText("说明")).toBeTruthy();
});

it("拖动滑块联动派生指标，重置回到默认值", () => {
  render(<PanelCard part={panel} />);
  const slider = screen.getByLabelText(/每月投入/);
  fireEvent.change(slider, { target: { value: "6000" } });
  expect(screen.getByText("¥1,440,000")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "重置参数" }));
  expect(screen.getByText("¥1,200,000")).toBeTruthy();
});

it("数值超出声明范围时不改状态", () => {
  render(<PanelCard part={panel} />);
  const field = screen.getByLabelText("年限");
  fireEvent.change(field, { target: { value: "999" } });
  expect(screen.getByText("¥1,200,000")).toBeTruthy();
  expect(screen.getByText("请输入 1 至 50")).toBeTruthy();
});

it("表格行与时间线可以选中", () => {
  render(<PanelCard part={panel} />);
  fireEvent.click(screen.getByText("240"));
  expect(screen.getByText("已选：月数 · 240")).toBeTruthy();
});

it("操作后把参数与读数交给焦点上送", async () => {
  const publish = vi.fn();
  render(
    <PanelFocusContext.Provider value={publish}>
      <PanelCard part={panel} messageId={7} />
    </PanelFocusContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText(/每月投入/), {
    target: { value: "6000" },
  });
  await waitFor(() =>
    expect(
      publish.mock.calls.some(
        ([focus]) => focus?.message === 7 && focus.state.monthly === 6000,
      ),
    ).toBe(true),
  );
  const focus = publish.mock.calls.at(-1)?.[0];
  expect(focus.label).toContain("复利估算");
  expect(focus.metrics[0]).toEqual({ label: "累计本金", text: "¥1,440,000" });
});

it("图表按参数生成序列并绘制", async () => {
  const chartPanel: Panel = {
    ...panel,
    computed: [],
    layout: {
      type: "chart",
      kind: "bar",
      x: { label: "年" },
      categories: ["一", "二"],
      series: [{ label: "月份", values: [12, 24] }],
      select: "point",
    },
  };
  render(<PanelCard part={chartPanel} />);
  await waitFor(() =>
    expect(
      plot.setOption.mock.calls.some(
        ([option]) => option.series?.[0]?.data?.length === 2,
      ),
    ).toBe(true),
  );
  expect(screen.getByLabelText("图表数据")).toBeTruthy();
  expect(screen.getByText("24")).toBeTruthy();
});

it("未知节点与未知组件不渲染也不报错", () => {
  const unknown = {
    ...panel,
    layout: { type: "iframe", src: "x" } as unknown as PanelNode,
  };
  render(<PanelCard part={unknown} />);
  expect(screen.getByRole("region", { name: "复利估算" })).toBeTruthy();
});
