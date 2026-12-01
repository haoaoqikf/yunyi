// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import App from "../src/App";
import { call, type TimelineData } from "../src/client";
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
vi.mock("echarts/charts", () => ({ BarChart: {} }));
vi.mock("echarts/components", () => ({
  GridComponent: {},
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
function boot(chart: boolean) {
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
        rule: null,
        feedback: null,
        reminder: null,
        event_url: null,
        detail: chart ? { chart: { type: "bar", days } } : {},
      },
    ],
  };
  vi.mocked(call).mockImplementation(async (method) =>
    method === "timeline"
      ? data
      : method === "settings"
        ? {
            providers: [],
            default: null,
            github: { repo: "", has_key: false },
            adapter: "",
          }
        : { ready: true },
  );
  render(<App />);
}
it("一条回答同时包含正文与图表，点柱子展开相同查询的明细", async () => {
  boot(true);
  await screen.findByText("今天新增一项");
  await screen.findByText("每日新增待处理 PR");
  await waitFor(() => expect(plot.on).toHaveBeenCalled());
  const chart = screen.getByText("每日新增待处理 PR");
  expect(chart.closest("article")?.textContent).toContain("今天新增一项");
  expect(screen.getByText("11-30 · 暂无数据")).toBeTruthy();
  const click = plot.on.mock.calls.find(([event]) => event === "click")![1];
  const { act } = await import("@testing-library/react");
  act(() => click({ dataIndex: 1 }));
  expect(screen.getByText("2026-12-01 · 1 个 PR")).toBeTruthy();
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  fireEvent.click(screen.getByText("11-30 · 暂无数据"));
  expect(screen.queryByText("demo/repo#42")).toBeNull();
});
it("普通回答只显示文字", async () => {
  boot(false);
  await screen.findByText("今天新增一项");
  expect(screen.queryByRole("figure")).toBeNull();
});
