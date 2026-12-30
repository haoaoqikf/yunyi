// @vitest-environment jsdom
import type { Panel, PanelNode } from "../src/contracts/panel";
import { PanelExpandContext } from "../src/panel/expand";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { render } from "./render";
import { afterEach, expect, it, vi } from "vitest";
import { PanelCard } from "../src/Panel";
import { PanelFocusContext } from "../src/panel/focus";
import { buildChartData } from "../src/panel/chartData";

// These cases assert panel state/readouts; the actual marks are exercised by
// approved-design and statistics in Chromium, not by jsdom.
vi.mock("../src/design-system/charts/CommonChart", () => ({
  CommonChart: ({ label }: { label: string }) => <div role="group" aria-label={label} />,
}));
const plot = vi.hoisted(() => ({
  setOption: vi.fn(),
  on: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock("echarts/core", async (original) => ({
  ...(await original<typeof import("echarts/core")>()), use: vi.fn(), init: () => plot,
}));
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
  expect(screen.getByText("说明")).toBeTruthy();
  expect(screen.queryByText("月末投入、按月复利估算。")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "查看说明" }));
  expect(screen.getByText("月末投入、按月复利估算。")).toBeTruthy();
});

it("数值超出声明范围时不改状态", () => {
  render(<PanelCard part={panel} />);
  const field = screen.getByLabelText("年限");
  fireEvent.change(field, { target: { value: "999" } });
  expect(screen.getByText("¥1,200,000")).toBeTruthy();
  expect(screen.getByText("请输入 1 至 50")).toBeTruthy();
});

it("分组网格展示计算后的进度、下拉值和开关值", () => {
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
  expect(screen.getByRole("combobox", { name: "档位" }).textContent).toContain("二档");
  expect(screen.getByRole("switch", { name: "收益再投入" }).getAttribute("aria-checked")).toBe("true");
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
    <PanelFocusContext.Provider value={{publish, revision: () => 0}}>
      <PanelCard part={panel} messageId={7} />
    </PanelFocusContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText("年限"), { target: { value: "24" } });
  await waitFor(() =>
    expect(
      publish.mock.calls.some(
        ([focus]) => focus?.message === 7 && focus.state.years === 24,
      ),
    ).toBe(true),
  );
  const focus = publish.mock.calls.at(-1)?.[0];
  expect(focus.label).toContain("复利估算");
  expect(focus.metrics[0]).toEqual({ label: "累计本金", text: "¥1,440,000" });
});

it("清除已预约的焦点发布，但保留面板状态和之后的主动操作", () => {
  vi.useFakeTimers();
  try {
    let revision = 0;
    const publish = vi.fn();
    render(<PanelFocusContext.Provider value={{publish, revision: () => revision}}>
      <PanelCard part={panel} messageId={7} />
    </PanelFocusContext.Provider>);
    const years = screen.getByLabelText("年限") as HTMLInputElement;
    fireEvent.change(years, { target: { value: "24" } });
    revision++;
    act(() => vi.advanceTimersByTime(120));
    expect(publish).not.toHaveBeenCalled();
    expect(years.value).toBe("24");
    fireEvent.change(years, { target: { value: "25" } });
    act(() => vi.advanceTimersByTime(120));
    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.calls[0][0].state.years).toBe(25);
  } finally { vi.useRealTimers(); }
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
    layout: { type: "vstack", children: [{ type: "number", bind: "years" }, { type: "chart", kind: "line", title: "逐年读数", x: { label: "年" }, series: [
      { label: "数值", values: { each: "year", from: 1, to: { expr: "years", ast: ["v", "years"] }, step: 1, expr: "year", ast: ["v", "year"] } },
    ] }] },
  };
  render(<PanelCard part={sequencePanel} />);
  const chart = await screen.findByRole("group", { name: "逐年读数（折线图）" }, { timeout: 8000 });
  const figure = chart.closest("figure")!;
  fireEvent.keyDown(within(figure).getByRole("button", { name: "图表选项" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "查看数据" }));
  await waitFor(() => expect(within(figure).getAllByRole("row")).toHaveLength(21));
  const input = screen.getByRole("spinbutton", { name: "年限" });
  fireEvent.change(input, { target: { value: "21" } });
  await waitFor(() => expect(within(figure).getAllByRole("row")).toHaveLength(22));
  fireEvent.click(screen.getByRole("button", { name: "重置参数" }));
  await waitFor(() => expect(within(figure).getAllByRole("row")).toHaveLength(21));
});

it.each([120, 121])("序列共 %i 点时保留缺失值，并只在确有省略时标记", (end) => {
  const data = buildChartData({
    type: "chart", kind: "line", x: { label: "序号" },
    series: [{ label: "读数", values: {
      each: "i", from: 1, to: end, step: 1,
      expr: "1 / (i - 1)", ast: ["/", 1, ["-", ["v", "i"], 1]],
    } }],
  }, {});
  const rows = data.points[0].values;
  expect(rows).toHaveLength(120);
  expect(rows.slice(0, 2)).toEqual([[1, null], [2, 1]]);
  expect(rows.at(-1)?.[0]).toBe(120);
  expect(data.truncated).toBe(end > 120);
});

it("内嵌与右侧面板共享同一版本的参数状态", () => {
  render(
    <>
      <PanelCard part={panel} messageId={77} />
      <PanelCard part={panel} messageId={77} />
    </>,
  );
  const fields = screen.getAllByRole("spinbutton", { name: "年限" }) as HTMLInputElement[];
  fireEvent.change(fields[0], { target: { value: "24" } });
  expect(fields[1].value).toBe("24");
  fireEvent.click(screen.getAllByRole("button", { name: "重置参数" })[1]);
  expect(fields[0].value).toBe("20");
});

it("参数变化仅清除值已改变的动态选点，后续引用不再携带旧数", async () => {
  const testPanel: Panel = {
    type: "panel", title: "动态选点",
    state: [
      { name: "scale", kind: "number", label: "系数", default: 2, min: 1, max: 10, step: 1 },
      { name: "other", kind: "number", label: "无关参数", default: 1, min: 1, max: 10, step: 1 },
    ],
    computed: [{name: "factor", expr: "scale + 1", ast: ["+", ["v", "scale"], 1]}],
    layout: {type: "vstack", children: [{type: "number", bind: "scale"}, {type: "number", bind: "other"},
      {type: "chart", kind: "line", title: "动态读数", select: "point", x: {label: "横轴"},
       series: [{label: "观测", values: {each: "x", from: 1, to: 3, step: 1,
         expr: "x * factor", ast: ["*", ["v", "x"], ["v", "factor"]]}}]},
      {type: "chart", kind: "bar", title: "固定读数", select: "point", x: {label: "类别"},
       categories: ["甲", "乙"], series: [{label: "固定", values: [10, 20]}]},
    ]},
  };
  const publish = vi.fn();
  render(<PanelFocusContext.Provider value={{publish, revision: () => 0}}><PanelCard part={testPanel} messageId={4726} /></PanelFocusContext.Provider>);
  const dynamic = (await screen.findByRole("group", {name: "动态读数（折线图）"}, {timeout: 8000})).closest("figure")!;
  fireEvent.keyDown(within(dynamic).getByRole("button", {name: "图表选项"}), {key: "ArrowDown"});
  fireEvent.click(await screen.findByRole("menuitemcheckbox", {name: "查看数据"}));
  fireEvent.click(await within(dynamic).findByRole("button", {name: /^选择.*2.*6$/}));
  await within(dynamic).findByText(/已选：观测.*2, 6/);
  fireEvent.change(screen.getByRole("spinbutton", {name: "无关参数"}), {target: {value: "2"}});
  expect(within(dynamic).getByText(/已选：观测.*2, 6/)).toBeTruthy();
  fireEvent.change(screen.getByRole("spinbutton", {name: "系数"}), {target: {value: "3"}});
  await within(dynamic).findByRole("button", {name: /^选择.*2.*8$/});
  expect(within(dynamic).queryByText(/已选：观测.*2, 6/)).toBeNull();
  await waitFor(() => expect(publish.mock.lastCall?.[0]).toMatchObject({state: {scale: 3, other: 2}, selection: undefined}));

  const fixed = (await screen.findByRole("img", {name: "固定读数（柱状图）"}, {timeout: 8000})).closest("figure")!;
  fireEvent.keyDown(within(fixed).getByRole("button", {name: "图表选项"}), {key: "ArrowDown"});
  fireEvent.click(await screen.findByRole("menuitemcheckbox", {name: "查看数据"}));
  const pick = await within(fixed).findByRole("button", {name: /^选择 甲.*10$/});
  fireEvent.click(pick);
  fireEvent.change(screen.getByRole("spinbutton", {name: "系数"}), {target: {value: "4"}});
  expect(pick.getAttribute("aria-pressed")).toBe("true");
});

it("图表只换外观时同一图的选点、明细和已挂载画布不重置", async () => {
  const part: Panel = { type: "panel", title: "利润", state: [], computed: [], layout: {
    type: "chart", kind: "bar", x: {label:"季度"}, y: {label:"利润",unit:"亿元"},
    categories:["Q1","Q2"], series:[{label:"利润",values:[100,150]}], select:"point",
  }};
  const legacyShow = vi.fn();
  const view = render(<PanelExpandContext.Provider value={{open:null,outlet:null,show:legacyShow}}>
    <PanelCard part={part} messageId={1} />
  </PanelExpandContext.Provider>);
  const figure = await screen.findByRole("figure", {name:"利润"});
  fireEvent.keyDown(within(figure).getByRole("button",{name:"图表选项"}),{key:"ArrowDown"});
  expect(screen.queryByRole("menuitem",{name:/展开/})).toBeNull();
  expect(legacyShow).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("menuitemcheckbox",{name:"查看数据"}));
  fireEvent.click(within(figure).getByRole("button",{name:/选择 Q2/}));
  expect(within(figure).getByRole("status",{name:/已选.*Q2/}).textContent).toContain("150");
  view.rerender(<PanelExpandContext.Provider value={{open:null,outlet:null,show:legacyShow}}>
    <PanelCard part={{...part,layout:{...part.layout,appearance:{color:"#006887"}} as PanelNode}} messageId={1} />
  </PanelExpandContext.Provider>);
  expect(screen.getByRole("figure",{name:"利润"})).toBe(figure);
  expect(figure.getAttribute("data-chart-accent")).toBe("#006887");
  expect(within(figure).getByRole("button",{name:/选择 Q2/}).getAttribute("aria-pressed")).toBe("true");
  expect(plot.dispose).not.toHaveBeenCalled();
});

it("renders semantic text and quiet status icons without promoting all copy to headings", () => {
  const { container } = render(<PanelCard part={{
    type:"panel",title:"经营摘要",state:[],computed:[],layout:{type:"vstack",children:[
      {type:"text",role:"headline",text:"营收回升"},
      {type:"text",role:"key_number",tone:"positive",text:"+21%"},
      {type:"text",role:"caption",text:"环比"},
      {type:"text",role:"source",text:"四季度报告"},
      {type:"text",role:"body",tone:"warning",text:"现金流波动"},
      {type:"text",tone:"strong",text:"原有普通内容"},
    ]},
  }} />);
  expect(screen.getByRole("heading",{name:"营收回升",level:4})).toBeTruthy();
  expect(container.querySelector('[data-text-role="metric"]')?.textContent).toBe("+21%");
  expect(container.querySelector('[data-text-role="source"]')?.textContent).toBe("四季度报告");
  expect(container.querySelector('[data-text-role="caption"]')?.textContent).toBe("环比");
  expect(screen.getByText("原有普通内容").parentElement?.dataset.textRole).toBe("body");
  expect(screen.getByText("现金流波动").parentElement?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  expect(container.querySelectorAll(".panel-text > svg")).toHaveLength(2);
});

it("窄窗直接显示可键盘滚动的矩阵，无需展开入口", () => {
  render(<PanelCard messageId={1} part={{
    type:"panel",title:"现场布局",state:[],computed:[],
    layout:{type:"matrix", title:"场地矩阵",rows:2,columns:14,cells:[[1,1,"入口"],[2,14,"出口"]]},
  }} />);
  const table=screen.getByRole("table",{name:"场地矩阵"});
  expect(within(table).getByRole("cell",{name:"出口"})).toBeTruthy();
  expect(screen.getByRole("region",{name:"场地矩阵"}).tabIndex).toBe(0);
  expect(screen.queryByRole("button",{name:/^展开$/})).toBeNull();
});
