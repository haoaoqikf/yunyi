// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Panel, PanelNode } from "../src/client";
import { PanelCard } from "../src/Panel";
import { ReplyStream } from "../src/StreamingReply";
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
  HeatmapChart: {},
  BoxplotChart: {},
  FunnelChart: {},
  SankeyChart: {},
  GraphChart: {},
  TreemapChart: {},
}));
vi.mock("echarts/components", () => ({
  GridComponent: {},
  LegendComponent: {},
  TooltipComponent: {},
  VisualMapComponent: {},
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

it("分组网格中的下拉框和开关共同更新进度", () => {
  render(<PanelCard part={{
    ...panel,
    layout: { type: "group", title: "配置", children: [
      { type: "grid", columns: 2, children: [
        { type: "select", bind: "term" },
        { type: "toggle", bind: "reinvest" },
      ] },
      { type: "divider" },
      { type: "tag", text: "估算", tone: "warning" },
      { type: "progress", label: "完成率", max: 2, value: {
        expr: "if(reinvest, term, 0)", ast: ["call", "if", [["v", "reinvest"], ["v", "term"], 0]],
      } },
    ] },
  }} />);
  expect(screen.getByText("配置")).toBeTruthy();
  expect(screen.getByText("估算")).toBeTruthy();
  expect(screen.getByRole("separator")).toBeTruthy();
  const progress = screen.getByRole("progressbar") as HTMLProgressElement;
  expect(progress.value).toBe(1);
  fireEvent.change(screen.getByRole("combobox", { name: "档位" }), { target: { value: "1" } });
  expect(progress.value).toBe(0.5);
  fireEvent.click(screen.getByRole("checkbox", { name: "收益再投入" }));
  expect(progress.value).toBe(0);
});

it("表格行与时间线可以选中", () => {
  render(<PanelCard part={panel} />);
  fireEvent.click(screen.getByText("240"));
  expect(screen.getByText("已选：月数 · 240")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "结束" }));
  expect(screen.getByText("已选：结束")).toBeTruthy();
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
  await waitFor(() => {
    expect(
      plot.setOption.mock.calls.some(
        ([option]) => option.series?.[0]?.data?.length === 2,
      ),
    ).toBe(true);
  }, { timeout: 3000 });
  expect(screen.getByLabelText("图表数据")).toBeTruthy();
  expect(screen.getByText("24")).toBeTruthy();
});

it("未知节点不会阻止同一面板的有效节点渲染", () => {
  const unknown = {
    ...panel,
    layout: { type: "vstack", children: [
      { type: "iframe", src: "x" },
      { type: "text", text: "保留下来的说明" },
    ] } as unknown as PanelNode,
  };
  render(<PanelCard part={unknown} />);
  expect(screen.getByRole("region", { name: "复利估算" })).toBeTruthy();
  expect(screen.getByText("保留下来的说明")).toBeTruthy();
  expect(document.querySelector("iframe")).toBeNull();
});

it("序列边界 AST 随参数扩展数据并在重置时还原", async () => {
  const sequencePanel: Panel = {
    type: "panel", title: "序列测试",
    state: [{ name: "years", kind: "number", label: "年限", default: 20, min: 1, max: 50, step: 1 }],
    computed: [],
    layout: { type: "vstack", children: [{ type: "slider", bind: "years" }, { type: "chart", kind: "line", title: "逐年读数", x: { label: "年" }, series: [
      { label: "数值", values: { each: "year", from: 1, to: { expr: "years", ast: ["v", "years"] }, step: 1, expr: "year", ast: ["v", "year"] } },
    ] }] },
  };
  render(<PanelCard part={sequencePanel} />);
  const chart = await screen.findByRole("img", { name: "逐年读数（折线图）" }, { timeout: 3000 });
  const figure = chart.closest("figure")!;
  fireEvent.click(within(figure).getByText("数据"));
  await waitFor(() => expect(within(figure).getAllByRole("row")).toHaveLength(21));
  const input = screen.getByRole("slider", { name: "年限" });
  fireEvent.change(input, { target: { value: "21" } });
  await waitFor(() => expect(within(figure).getAllByRole("row")).toHaveLength(22));
  expect(plot.setOption).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "重置参数" }));
  await waitFor(() => expect(within(figure).getAllByRole("row")).toHaveLength(21));
});

it.each([120, 121])("序列共 %i 点时保留缺失值，并只在确有省略时提示", async (end) => {
  render(<PanelCard part={{
    type: "panel", title: "采样上限", state: [], computed: [],
    layout: {
      type: "chart", kind: "line", x: { label: "序号" },
      series: [{ label: "读数", values: {
        each: "i", from: 1, to: end, step: 1,
        expr: "1 / (i - 1)", ast: ["/", 1, ["-", ["v", "i"], 1]],
      } }],
    },
  }} />);
  await waitFor(() => {
    const option = plot.setOption.mock.lastCall?.[0];
    expect(option?.series[0].data).toHaveLength(120);
    expect(option.series[0].data.slice(0, 2)).toEqual([[1, null], [2, 1]]);
  });
  fireEvent.click(screen.getByText("数据"));
  const table = screen.getByRole("table", { name: "图表数据" });
  expect(within(table).getAllByRole("row")).toHaveLength(121);
  expect(within(table).getAllByRole("row").at(-1)?.textContent).toContain("120");
  expect(Boolean(screen.queryByText("数据点过多，只显示前 120 项。"))).toBe(end > 120);
});

it.each([
  ["line", "line"], ["bar", "bar"], ["area", "line"], ["scatter", "scatter"], ["pie", "pie"],
] as const)("%s 图表共享绘图和明细数据", async (kind, plotKind) => {
  render(<PanelCard part={{
    ...panel, computed: [],
    layout: {
      type: "chart", kind, title: "图表类型", x: { label: "类别" },
      categories: kind === "scatter" ? undefined : ["甲", "乙"],
      series: kind === "scatter"
        ? [{ label: "示例", points: [[1, 17], [2, 28]] }]
        : [{ label: "示例", values: [17, 28] }],
    },
  }} />);
  await waitFor(() => expect(plot.setOption.mock.lastCall?.[0].series[0].type).toBe(plotKind));
  fireEvent.click(screen.getByText("数据"));
  const table = screen.getByRole("table", { name: "图表数据" });
  expect(within(table).getByText("17")).toBeTruthy();
  expect(within(table).getByText("28")).toBeTruthy();
});

it("内嵌与右侧面板共享同一版本的参数状态", () => {
  render(
    <>
      <PanelCard part={panel} messageId={77} />
      <PanelCard part={panel} messageId={77} />
    </>,
  );
  const sliders = screen.getAllByLabelText(/每月投入/);
  fireEvent.change(sliders[0], { target: { value: "6000" } });
  expect((sliders[1] as HTMLInputElement).value).toBe("6000");
  fireEvent.click(screen.getAllByRole("button", { name: "重置参数" })[1]);
  expect((sliders[0] as HTMLInputElement).value).toBe("5000");
});
