// @vitest-environment jsdom
import type { TimelineData, ChatMessage } from "../src/contracts/conversation";
import type { ReplyComponent, PanelNode } from "../src/contracts/panel";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { render } from "./render";
import { afterEach, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import App from "../src/App";
import { call } from "../src/client";
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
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
vi.mock("echarts/core", async (original) => ({
  ...(await original<typeof import("echarts/core")>()),
  use: vi.fn(),
  init: () => plot,
}));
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
        id: 1, role: "用户", body: "今天有什么变化？", status: "完成",
        created: new Date().toISOString(), item: null, detail: {},
      },
      {
        id: 2, reply_to: 1,
        role: "云仪",
        body: "今天新增一项",
        status: "完成",
        created: new Date().toISOString(),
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
      : method === "chat.send"
        ? { id: data.messages.at(-1)?.id ?? 1 }
        : method === "settings"
        ? {
            providers: [],
            default: null,
          }
        : { ready: true };
  });
  render(<App />);
}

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

it("普通回答只显示文字", async () => {
  boot({});
  await screen.findByText("今天新增一项", {}, { timeout: 4000 });
  expect(screen.queryByRole("figure")).toBeNull();
});

it("语义布局分段后，长文首标题和后续小节保留各自层级", async () => {
  const title = "# 交付报告\n\n";
  const body = title + "## 实施步骤\n\n核查依据。";
  boot({ answer_page: {
    document: true, source: "fallback", reason: "none", regions: [],
    blocks: {
      t0: { start: 0, end: title.length, ready: true },
      t1: { start: title.length, end: body.length, ready: true },
    },
    semantic: {
      version: 1, source: "legacy", readingOrder: ["intro", "steps"], relations: [],
      units: [
        { id: "intro", items: ["t0"], importance: "primary", role: "heading" },
        { id: "steps", items: ["t1"], importance: "secondary", role: "reading" },
      ],
    },
  } }, (method, _, data) => {
    if (method === "timeline") data.messages[1].body = body;
  });
  const heading = await screen.findByRole("heading", { level: 1, name: "交付报告" });
  const section = screen.getByRole("heading", { level: 2, name: "实施步骤" });
  expect(heading.closest("[data-semantic-page]")).toBeTruthy();
  expect(heading.closest("[data-answer-chapter]")).toBeNull();
  expect(section.closest("[data-answer-chapter]")).toBeTruthy();
});

const panel = (title: string, layout: PanelNode, after?: number): ReplyComponent =>
  ({ type: "panel", title, layout, state: [], computed: [], after });
const steps = panel("阅读安排", {
  type: "disclosure", items: [{ label: "午休", detail: "读两分钟" }],
});
const comparison = panel("空档", {
  type: "table", title: "空档", columns: ["时段", "分钟"], rows: [["早", "10"], ["午", "2"]],
});
const curve = panel("电容充电实测", {
  type: "chart", kind: "line", select: "point",
  x: { label: "时间", unit: "ms" }, y: { label: "电压", unit: "V" },
  series: [{ label: "电压", points: [[0, 0], [0.5, 1.235], [2, 3.16]] }],
});
it("按顺序展示同条消息的多个组件，继续对话仍保留展开和排序状态", async () => {
  let finish!: () => void;
  boot(
    { components: [comparison, curve, steps] },
    (method, _params, data) => {
      if (method === "chat.send")
        return new Promise<{id: number}>((resolve) => {
          finish = () => {
            const original = data.messages[1];
            data.messages = [
              ...data.messages,
              { ...data.messages[0], id: 3, body: "继续讲讲，刚才哪个最短？" },
              { ...original, id: 4, reply_to: 3, body: "午休最短", detail: {} },
            ];
            resolve({id: 3});
          };
        });
    },
  );
  const article = (await screen.findByText("今天新增一项")).closest("article")!;
  const reply = within(article);
  await reply.findByRole("figure", { name: "电容充电实测" }, { timeout: 12000 });
  const curveCard = within(
    await reply.findByRole("region", { name: "电容充电实测" }),
  );
  const comparisonCard = reply.getByRole("region", { name: "空档" });
  const chartCard = reply.getByRole("region", { name: "电容充电实测" });
  const stepsCard = reply.getByRole("region", { name: "阅读安排" });
  expect(comparisonCard.compareDocumentPosition(chartCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(chartCard.compareDocumentPosition(stepsCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.keyDown(curveCard.getByRole("button", { name: "图表选项" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "查看数据" }));
  fireEvent.click(curveCard.getByRole("button", { name: /1.235/ }));
  expect(curveCard.getAllByText(/已选：/)[0].textContent).toContain("1.235");
  const plotted = plot.setOption.mock.calls.find(
    ([option]) => option.series[0].type === "line",
  )![0];
  expect(plotted.xAxis.type).toBe("value");
  expect(plotted.series[0].data[1]).toEqual([0.5, 1.235]);
  const table = reply.getByRole("table", { name: "空档" });
  fireEvent.click(within(table).getByRole("button", { name: "分钟" }));
  const disclosure = reply.getByRole("button", { name: "午休" });
  fireEvent.click(reply.getByText("午休"));
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "消息",
  });
  fireEvent.change(input, { target: { value: "继续讲讲，刚才哪个最短？" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  expect(input.value).toBe("");
  fireEvent.change(input, { target: { value: "下一条草稿" } });
  await waitFor(() => expect(typeof finish).toBe("function"));
  finish();
  await screen.findByText("午休最短");
  expect(input.value).toBe("下一条草稿");
  expect(disclosure.getAttribute("aria-expanded") === "true" && disclosure.isConnected).toBe(true);
  expect(curveCard.getAllByText(/已选：/)[0].textContent).toContain("1.235");
  expect(within(table).getAllByRole("row")[1].textContent).toBe("午2");
});

it("定位事项只给下一句话提供线索，随后直接在同一输入框转题", async () => {
  const sent: Record<string, unknown>[] = [];
  const item = "demo/course#42";
  boot({}, (method, params, data) => {
    if (method === "timeline")
      return {
        ...data,
        items: [{ id: item, state: "等评审", last_message: 2 }],
      };
    if (method === "chat.send") sent.push(params);
  });
  const input = await screen.findByRole("textbox", { name: "消息" });
  const reading = await screen.findByRole("region", { name: "当前回答" });
  const note = await within(reading).findByText("今天新增一项");
  note.closest("article")!.scrollIntoView = vi.fn();
  openReminder(2, item);
  expect(await screen.findByRole("region", { name: "连续对话" })).toBe(reading);
  for (const text of ["它在等什么？", "换个话题，教我 RC 充电。"]) {
    fireEvent.change(input, { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(screen.queryByText(item + " ×")).toBeNull());
    await waitFor(() => expect(sent.at(-1)?.text).toBe(text));
  }
  expect(sent.map((turn) => turn.reference)).toEqual([item, null]);
  expect(screen.getByRole("region", { name: "当前回答" })).toBe(reading);
  expect(screen.getByRole("textbox", { name: "消息" })).toBe(input);
});

it("在对话记录加载更早页面，发新指令后可回历史核对原记录", async () => {
  boot({}, (method, params, data) => {
    const latest = { ...data.messages[1], id: 101, reply_to: 100 };
    if (method === "timeline") {
      if (params.at === 99)
        return {
          ...data,
          messages: [{ ...latest, id: 99, reply_to: null, body: "相邻的旧记录" }],
          surfaces: [{
            id: "approval:old", kind: "approval", origin: "client", message: 99,
            container: "inline", payload: { tool_name: "write_file" },
            state: "拒绝", outcome: "已拒绝历史操作", phase: "settled",
            revision: 2, actions: [], created: "2026-12-01 10:00:00",
          }],
          older: false,
        };
      return {
        ...data,
        messages: [{ ...data.messages[0], id: 100 }, latest, ...data.messages.slice(2)],
        older: true,
      };
    }
    if (method === "chat.send") {
      data.messages = [
        ...data.messages,
        { ...data.messages[0], id: 102, body: "继续" },
        { ...latest, id: 103, reply_to: 102, body: "新的答复" },
      ];
      return { id: 102 };
    }
  });
  expect(await screen.findByRole("region", { name: "当前回答" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "更早的记录" })).toBeNull();
  fireEvent.change(await screen.findByRole("textbox", {name:"消息"}), {target:{value:"查看连续对话"}});
  fireEvent.click(screen.getByRole("button", {name:"发送"}));
  fireEvent.click(await screen.findByRole("button", { name: "更早的记录" }));
  await screen.findByText("相邻的旧记录");
  expect(screen.getByText("已拒绝历史操作")).toBeTruthy();
  expect(screen.getByText("今天新增一项")).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), {
    target: { value: "继续" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  const reading = await screen.findByRole("region", { name: "当前回答" });
  expect(await within(reading).findByText("新的答复")).toBeTruthy();
  expect(within(reading).queryByText("已拒绝历史操作")).toBeNull();
  fireEvent.change(await screen.findByRole("textbox", {name:"消息"}), {target:{value:"查看连续对话"}});
  fireEvent.click(screen.getByRole("button", {name:"发送"}));
  const history = within(await screen.findByRole("region", { name: "连续对话" }));
  expect(await history.findByText("已拒绝历史操作")).toBeTruthy();
  expect(history.getAllByRole("article").map((article) => article.id)).toEqual([
    "msg-99",
    "msg-100",
    "msg-101",
    "msg-102",
    "msg-103",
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
          id: "sample", name: "持续观察", source: data.messages[1].id,
          state: paused ? "暂停" : "启用", revision: paused ? 3 : 2,
          schedule: { kind: "interval", seconds: 3600 }, delivery: "notification",
          due: null, blocked: false,
        }],
      };
    }
  });
  fireEvent.click(await screen.findByRole("button", { name: "管理后台任务" }));
  const board = within(await screen.findByRole("region", { name: "后台任务" }));
  fireEvent.click(await board.findByRole("button", { name: "暂停" }));
  await board.findByRole("button", { name: "恢复" });
  expect(actions).toEqual([{ id: "sample", action: "pause", revision: 2 }]);
});

it("图表紧随结论，统计口径和来源排在图后，年份不加分组符", async () => {
  boot({
    components: [panel("人口趋势", {
      type: "chart", kind: "line", x: { label: "年份", unit: "年" }, y: { label: "年末人口", unit: "万人" },
      series: [{ label: "人口", points: [[2006, 131448], [2021, 141260], [2025, 140489]] }],
    }, Array.from("人口在 2021 年达到阶段峰值。").length)],
  }, (method, _params, data) => {
    if (method === "timeline") {
      data.messages[1].body = "人口在 2021 年达到阶段峰值。\n\n### 统计口径与来源\n\n2020 年数据经普查校准。";
    }
  });
  const chart = await screen.findByRole("figure", { name: "人口趋势" }, { timeout: 12000 });
  const summary = await screen.findByText("人口在 2021 年达到阶段峰值。");
  const note = await screen.findByText("2020 年数据经普查校准。");
  expect(summary.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(chart.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(plot.setOption.mock.lastCall?.[0].xAxis.type).toBe("value");
  fireEvent.keyDown(within(chart).getByRole("button", { name: "图表选项" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "查看数据" }));
  const readout = within(within(chart).getByRole("table", { name: "图表数据" }));
  const yearColumn = readout.getAllByRole("columnheader").indexOf(readout.getByRole("columnheader", { name: /年份/ }));
  expect(readout.getAllByRole("row").slice(1).map(row =>
    within(row).getAllByRole("cell")[yearColumn].textContent)).toEqual(["2006", "2021", "2025"]);
});

it("比较表按真实数值排序并标记数字列", async () => {
  boot({ components: [panel("读数对比", {
    type: "table", title: "读数对比", columns: ["测量", "数值"],
    rows: [["甲", "1.9"], ["乙", "-2"], ["丙", "1.12"], ["丁", "1,020"]],
  })] });
  const card = within(await screen.findByRole("region", { name: "读数对比" }));
  const table = within(await card.findByRole("table"));
  expect(table.getByRole("columnheader", { name: "数值" }).getAttribute("data-align")).toBe("right");
  fireEvent.click(table.getByRole("button", { name: "数值" }));
  expect(table.getAllByRole("row").slice(1).map((row) =>
    within(row).getAllByRole('cell')[1].textContent)).toEqual(["-2", "1.12", "1.9", "1,020"]);
});
