// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import schema from "@yunyi/protocol/schema";
import { listen } from "@tauri-apps/api/event";
import App from "../src/App";
import { REPLY_VIEWS } from "../src/ReplyCard";
import {
  call,
  type TimelineData,
  type ChatMessage,
  type ReplyComponent,
} from "../src/client";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));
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
const days = [
  { date: "2026-11-30", covered: false, count: null, items: [] },
  {
    date: "2026-12-01",
    covered: true,
    count: 1,
    items: [
      { id: "demo/repo#42", url: "https://github.com/demo/repo/pull/42" },
    ],
  },
];
function boot(
  detail: ChatMessage["detail"],
  onRequest?: (
    method: string,
    params: Record<string, unknown>,
    data: TimelineData,
  ) => unknown,
) {
  const data: TimelineData = {
    items: [],
    tasks: [],
    memories: [],
    messages: [
      {
        id: 1,
        role: "云仪",
        body: "今天新增一项",
        status: "完成",
        created: "今天",
        item: null,




        detail,
      },
    ],
  };
  vi.mocked(call).mockImplementation(async (method, params = {}) => {
    const response = onRequest?.(method, params, data);
    if (response !== undefined) return response;
    return method === "timeline"
      ? data
      : method === "settings"
        ? {
            providers: [],
            default: null,
          }
        : { ready: true };
  });
  render(<App />);
}

it("打开旧时间线时只跳过已退役组件", async () => {
  boot({
    components: [
      { type: "linear_motion", title: "旧实验" } as unknown as ReplyComponent,
      { type: "comparison", title: "保留的比较表", columns: ["名称", "数量"], rows: [["甲", "2"]] },
    ],
  });
  const body = await screen.findByText("今天新增一项");
  const article = body.closest("article")!;
  expect(article.id).toBe("msg-1");
  expect(within(article).queryByText("旧实验")).toBeNull();
  expect(within(article).getByRole("table", { name: "保留的比较表" })).toBeTruthy();
});

/** 托盘通知定位事项：这是移除侧栏后仍然存在的定位入口。 */
function openReminder(message: number, item: string) {
  const sub = vi
    .mocked(listen)
    .mock.calls.find(([event]) => event === "open-reminder");
  expect(sub).toBeTruthy();
  act(() =>
    sub![1]({ event: "open-reminder", id: 1, payload: { message, item } }),
  );
}

it("一条回答同时包含正文与图表，点柱子展开相同查询的明细", async () => {
  boot({ chart: { type: "bar", days } });
  await screen.findByText("今天新增一项");
  await screen.findByText("每日新增事项", {}, { timeout: 3000 });
  await waitFor(() => expect(plot.on).toHaveBeenCalled());
  const chart = screen.getByText("每日新增事项");
  expect(chart.closest("article")?.textContent).toContain("今天新增一项");
  expect(screen.getByText("11-30 · 暂无数据")).toBeTruthy();
  const click = plot.on.mock.calls.find(([event]) => event === "click")![1];
  const { act } = await import("@testing-library/react");
  act(() => click({ dataIndex: 1 }));
  expect(screen.getByText("2026-12-01 · 1 项")).toBeTruthy();
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  fireEvent.click(screen.getByText("11-30 · 暂无数据"));
  expect(screen.queryByText("demo/repo#42")).toBeNull();
});
it("普通回答只显示文字", async () => {
  boot({});
  await screen.findByText("今天新增一项");
  expect(screen.queryByRole("figure")).toBeNull();
});

const steps: ReplyComponent = {
  type: "steps",
  title: "阅读安排",
  items: [{ label: "午休", detail: "读两分钟" }],
};
const comparison: ReplyComponent = {
  type: "comparison",
  title: "空档",
  columns: ["时段", "分钟"],
  rows: [
    ["早", "10"],
    ["午", "2"],
  ],
};
const curve: ReplyComponent = {
  type: "curve",
  title: "电容充电实测",
  x_label: "时间",
  x_unit: "ms",
  y_label: "电压",
  y_unit: "V",
  points: [
    [0, 0],
    [0.5, 1.235],
    [2, 3.16],
  ],
};
const bar: ReplyComponent = {
  type: "bar",
  title: "各方案成本",
  x_label: "方案",
  x_unit: "",
  y_label: "成本",
  y_unit: "元",
  categories: ["方案一", "方案二"],
  values: [120, 90],
};
it("按顺序展示同条消息的多个组件，继续对话仍保留展开和排序状态", async () => {
  let finish!: () => void;
  boot(
    { components: [comparison, curve, steps], chart: { type: "bar", days } },
    (method, _params, data) => {
      if (method === "chat.send")
        return new Promise<void>((resolve) => {
          finish = () => {
            data.messages = [
              ...data.messages,
              { ...data.messages[0], id: 2, body: "午休最短", detail: {} },
            ];
            resolve();
          };
        });
    },
  );
  const article = (await screen.findByText("今天新增一项")).closest("article")!;
  const reply = within(article);
  await reply.findByRole("figure");
  const curveCard = within(
    await reply.findByRole("region", { name: "电容充电实测" }),
  );
  expect(reply.getAllByRole("heading").map((h) => h.textContent)).toEqual([
    "空档",
    "电容充电实测",
    "阅读安排",
  ]);
  const readout = curveCard.getByLabelText("所选数据点");
  expect(readout.textContent).toBe("时间 0 ms · 电压 0 V");
  const select = curveCard.getByRole<HTMLSelectElement>("combobox", {
    name: "选择数据点",
  });
  fireEvent.change(select, { target: { value: "1" } });
  expect(readout.textContent).toBe("时间 0.5 ms · 电压 1.235 V");
  const plotted = plot.setOption.mock.calls.find(
    ([option]) => option.series[0].type === "line",
  )![0];
  expect(plotted.xAxis.type).toBe("value");
  expect(plotted.series[0].data[1]).toEqual([0.5, 1.235]);
  const clickPoint = plot.on.mock.calls.find(
    ([, query]) => query === "series.line",
  )![2];
  const { act } = await import("@testing-library/react");
  act(() => clickPoint({ dataIndex: 2 }));
  expect(select.value).toBe("2");
  expect(readout.textContent).toBe("时间 2 ms · 电压 3.16 V");
  const table = reply.getByRole("table");
  fireEvent.click(within(table).getByRole("button", { name: "分钟" }));
  const disclosure = reply.getByText("午休").closest("details")!;
  fireEvent.click(reply.getByText("午休"));
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "消息",
  });
  fireEvent.change(input, { target: { value: "刚才哪个最短？" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  expect(input.value).toBe("");
  fireEvent.change(input, { target: { value: "下一条草稿" } });
  finish();
  await screen.findByText("午休最短");
  expect(input.value).toBe("下一条草稿");
  expect(disclosure.open && disclosure.isConnected).toBe(true);
  expect(readout.isConnected && select.value === "2").toBe(true);
  expect(within(table).getAllByRole("row")[1].textContent).toBe("午2");
});

it("旧消息的单组件继续呈现", async () => {
  boot({ component: steps });
  expect((await screen.findByText("午休")).closest("details")).toBeTruthy();
});

it("定位事项只给下一句话提供线索，随后直接在同一输入框转题", async () => {
  const sent: Record<string, unknown>[] = [];
  const item = "demo/course#42";
  boot({}, (method, params, data) => {
    if (method === "timeline")
      return {
        ...data,
        items: [{ id: item, state: "等评审", last_message: 1 }],
      };
    if (method === "chat.send") sent.push(params);
  });
  const input = await screen.findByRole("textbox", { name: "消息" });
  const thread = screen.getByRole("region", { name: "连续对话" });
  thread.querySelector("article")!.scrollIntoView = vi.fn();
  openReminder(1, item);
  for (const text of ["它在等什么？", "换个话题，教我 RC 充电。"]) {
    fireEvent.change(input, { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(screen.queryByText(item + " ×")).toBeNull());
    await waitFor(() => expect(sent.at(-1)?.text).toBe(text));
  }
  expect(sent.map((turn) => turn.reference)).toEqual([item, null]);
  expect(screen.getByRole("region", { name: "连续对话" })).toBe(thread);
  expect(screen.getByRole("textbox", { name: "消息" })).toBe(input);
});

it("向上加载历史后仍保留后续记录，新提问在同一时间线追加", async () => {
  boot({}, (method, params, data) => {
    const latest = { ...data.messages[0], id: 101 };
    if (method === "timeline") {
      if (params.at === 100)
        return {
          ...data,
          messages: [{ ...latest, id: 100, body: "相邻的旧记录" }],
          surfaces: [{
            id: "approval:old", kind: "approval", origin: "client", message: 100,
            container: "inline", payload: { tool_name: "write_file" },
            state: "拒绝", outcome: "已拒绝历史操作", phase: "settled",
            revision: 2, actions: [], created: "2026-12-01 10:00:00",
          }],
          older: false,
        };
      return {
        ...data,
        messages: [latest, ...data.messages.slice(1)],
        older: true,
      };
    }
    if (method === "chat.send")
      data.messages = [
        ...data.messages,
        { ...latest, id: 102, body: "新的答复" },
      ];
  });
  fireEvent.click(await screen.findByRole("button", { name: "更早的记录" }));
  await screen.findByText("相邻的旧记录");
  expect(screen.getByText("已拒绝历史操作")).toBeTruthy();
  expect(screen.getByText("今天新增一项")).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), {
    target: { value: "继续" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("新的答复");
  expect(screen.getByText("已拒绝历史操作")).toBeTruthy();
  expect(screen.getAllByRole("article").map((article) => article.id)).toEqual([
    "msg-100",
    "msg-101",
    "msg-102",
  ]);
});

it("后台任务的暂停动作提交当前版本", async () => {
  const actions: unknown[] = [];
  let paused = false;
  boot({}, (method, params, data) => {
    if (method === "background.action") {
      actions.push(params);
      paused = true;
      return {};
    }
    if (method === "timeline") {
      return {
        ...data,
        background: [{
          id: "sample", name: "持续观察", source: data.messages[0].id,
          state: paused ? "暂停" : "启用", revision: paused ? 3 : 2,
          due: null, blocked: false,
        }],
      };
    }
  });
  fireEvent.click(await screen.findByRole("button", { name: "暂停" }));
  await screen.findByRole("button", { name: "恢复" });
  expect(actions).toEqual([{ id: "sample", action: "pause", revision: 2 }]);
});

it("柱状图按分类顺序画柱，并把数值以列表给出", async () => {
  boot({ components: [bar] });
  const card = within(
    await screen.findByRole("region", { name: "各方案成本" }),
  );
  expect(card.getByText("方案一 · 120 元")).toBeTruthy();
  expect(card.getByText("方案二 · 90 元")).toBeTruthy();
  expect(card.getByLabelText("成本按方案的柱状图")).toBeTruthy();
  // 只读展示：柱状图不提供任何操作控件。
  expect(card.queryByRole("button")).toBeNull();
  await waitFor(() =>
    expect(
      plot.setOption.mock.calls.find(([option]) => option.series[0].type === "bar"),
    ).toBeTruthy(),
  );
  const option = plot.setOption.mock.calls.find(
    ([value]) => value.series[0].type === "bar",
  )![0];
  expect(option.xAxis.data).toEqual(["方案一", "方案二"]);
  expect(option.series[0].data).toEqual([120, 90]);
});

it("回答组件的视图登记与协议类型取值一致", () => {
  const kinds = (
    schema as {
      definitions: {
        component: { oneOf: { properties: { type: { const: string } } }[] };
      };
    }
  ).definitions.component.oneOf
    .map((variant) => variant.properties.type.const)
    .sort();
  expect(Object.keys(REPLY_VIEWS).sort()).toEqual(kinds);
});

it("图表紧随结论，统计口径和来源排在图后，年份不加分组符", async () => {
  boot({
    components: [{
      type: "curve", title: "人口趋势", x_label: "年份", x_unit: "年",
      y_label: "年末人口", y_unit: "万人", points: [[2006, 131448], [2021, 141260], [2025, 140489]],
    }],
  }, (method, _params, data) => {
    if (method === "timeline") {
      data.messages[0].body = "人口在 2021 年达到阶段峰值。\n\n### 统计口径与来源\n\n2020 年数据经普查校准。";
    }
  });
  const chart = await screen.findByRole("region", { name: "人口趋势" });
  const summary = await screen.findByText("人口在 2021 年达到阶段峰值。");
  const note = await screen.findByText("2020 年数据经普查校准。");
  expect(summary.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(chart.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(plot.setOption.mock.lastCall?.[0].xAxis.axisLabel.formatter(2006)).toBe("2006");
});

it("比较表按真实数值排序并标记数字列", async () => {
  boot({ components: [{
    type: "comparison", title: "读数对比", columns: ["测量", "数值"],
    rows: [["甲", "1.9"], ["乙", "-2"], ["丙", "1.12"], ["丁", "1,020"]],
  }] });
  const table = within(await screen.findByRole("table", { name: "读数对比" }));
  fireEvent.click(table.getByRole("button", { name: "数值" }));
  expect(table.getAllByRole("row").slice(1).map((row) =>
    row.querySelector('[data-numeric="true"]')?.textContent)).toEqual(["-2", "1.12", "1.9", "1,020"]);
});
