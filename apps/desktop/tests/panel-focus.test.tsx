// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import App from "../src/App";
import { call, type ChatMessage, type Panel } from "../src/client";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(null) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));
vi.mock("echarts/core", () => ({
  use: vi.fn(),
  init: () => ({ setOption: vi.fn(), on: vi.fn(), resize: vi.fn(), dispose: vi.fn() }),
}));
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
  localStorage.clear();
});

const panel: Panel = {
  type: "panel",
  title: "复利估算",
  note: "月末投入。",
  state: [
    {
      name: "monthly",
      kind: "number",
      label: "每月投入",
      default: 5000,
      min: 0,
      max: 100000,
      step: 100,
    },
  ],
  computed: [
    { name: "months", expr: "6 + 6", ast: ["+", 6, 6] },
  ],
  layout: {
    type: "vstack",
    children: [
      {
        type: "metric",
        label: "本金",
        value: { expr: "months", ast: ["v", "months"] },
        format: { style: "currency", digits: 0 },
      },
      { type: "slider", bind: "monthly" },
    ],
  },
};

const user: ChatMessage = {
  id: 1,
  body: "算一下复利",
  created: "2026-12-01 00:00:00",
  status: "完成",
  role: "用户",
  item: null,




  detail: {},
};
const reply: ChatMessage = {
  ...user,
  id: 2,
  body: "按月估算",
  role: "云仪",
  reply_to: 1,
  detail: { components: [panel] },
};

it("操作面板后带上焦点提问，并在发送后清空", async () => {
  vi.mocked(call).mockImplementation(async (method: string) => {
    if (method === "status") return { ready: true };
    if (method === "timeline")
      return { messages: [user, reply], items: [], memories: [], tasks: [] };
    if (method === "settings") return { providers: [], default: null };
    if (method === "chat.send") return { id: 9 };
    return {};
  });
  render(<App />);
  const card = await screen.findByRole(
    "region",
    { name: "复利估算" },
    { timeout: 4000 },
  );
  expect(card).toBeTruthy();

  fireEvent.change(screen.getByLabelText(/每月投入/), {
    target: { value: "6000" },
  });
  const chip = await screen.findByText(/界面：复利估算/, {}, { timeout: 4000 });
  expect(chip.textContent).toContain("每月投入");

  const editor = screen.getByRole("textbox", { name: "消息" });
  fireEvent.change(editor, { target: { value: "如果改成 5 年呢" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));

  await waitFor(
    () =>
      expect(
        vi.mocked(call).mock.calls.some(([method]) => method === "chat.send"),
      ).toBe(true),
    { timeout: 4000 },
  );
  const send = vi
    .mocked(call)
    .mock.calls.find(([method]) => method === "chat.send");
  const params = send?.[1] as { focus?: { state: { monthly: number } } };
  expect(params.focus?.state.monthly).toBe(6000);
  await waitFor(() => expect(screen.queryByText(/界面：复利估算/)).toBeNull());
});
