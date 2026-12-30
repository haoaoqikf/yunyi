// @vitest-environment jsdom
import type { ChatMessage, ReplySnapshot, TimelineData } from "../src/contracts/conversation";
import type { ReplyComponent } from "../src/contracts/panel";
import { HintProvider } from "../src/design-system/components/Hint";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
vi.mock("../src/Panel", async (original) => ({
  ...(await original<typeof import("../src/Panel")>()),
}));
beforeEach(()=>{ localStorage.clear(); sessionStorage.clear(); });
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const question: ChatMessage = {
  id: 10,
  role: "用户",
  status: "发送中",
  body: "比较两组数据，再给出检查步骤",
  created: new Date().toISOString(),
  item: null,
  detail: {},




};
const table = {
  type: "panel", title: "实验数据", state: [], computed: [],
  layout: { type: "table", title: "实验数据", columns: ["编号", "绝对值"],
    rows: [["甲", "2"], ["乙", "1"]] },
} satisfies ReplyComponent;
const steps: ReplyComponent = {
  type: "panel", title: "检查步骤", state: [], computed: [],
  layout: { type: "disclosure", items: [{ label: "检查平衡点", detail: "此处加速度为零" }] },
};
function boot(
  messages: ChatMessage[],
  streaming?: ReplySnapshot,
  onRequest?: (
    method: string,
    params: Record<string, unknown>,
    data: TimelineData,
  ) => unknown,
) {
  const data: TimelineData = {
    messages,
    streams: streaming ? [streaming] : [],
    tasks: [],
    items: [],
    memories: [],
  };
  vi.mocked(call).mockImplementation(async (method, params = {}) => {
    const response = onRequest?.(method, params, data);
    if (response !== undefined) return response;
    if (method === "timeline") return { ...data, messages: [...data.messages] };
    if (method === "settings")
      return { providers: [], default: null };
    return { ready: true };
  });
  render(<HintProvider><App /></HintProvider>);
  function emit(name: string, value: unknown) {
    const sub = vi
      .mocked(listen)
      .mock.calls.find(([event]) => event === "core-event");
    expect(sub).toBeTruthy();
    act(() =>
      sub![1]({
        event: "core-event",
        id: 1,
        payload: { version: 1, kind: "event", name, data: value },
      }),
    );
  }
  function send(seq: number, body: string, components: ReplyComponent[] = []) {
    emit("chat.stream", { question: 10, seq, body, components });
  }
  /** 托盘通知定位事项：这是移除侧栏后仍然存在的定位入口。 */
  function reminder(message: number, item: string) {
    const sub = vi
      .mocked(listen)
      .mock.calls.find(([event]) => event === "open-reminder");
    expect(sub).toBeTruthy();
    act(() =>
      sub![1]({ event: "open-reminder", id: 1, payload: { message, item } }),
    );
  }
  function finish(body: string, components: ReplyComponent[]) {    data.streams = [];
    data.messages = data.messages.map((m) =>
      m.id === 10 ? { ...m, status: "完成" } : m,
    );
    data.messages.push({
      ...question,
      id: 11,
      reply_to: 10,
      role: "云仪",
      status: "完成",
      body,
      detail: { components },
    });
    emit("timeline", {});
  }
  return { data, emit, send, finish, reminder };
}
const body = "这两组数据都来自同一个弹簧实验，接下来我们逐项对照并检查。";
it("正文就绪即出现，表行与步骤在同一消息增量展示，确认后保留控件状态", async () => {
  const legacy = {
    ...question,
    id: 1,
    status: "完成",
    body: "课堂记录",
    detail: { classroom: { origin: "physics", message: 1 } },
  };
  const { send, finish } = boot([legacy, question]);
  await screen.findByText("正在处理");
  expect(screen.queryByText("课堂演练")).toBeNull();
  const priorReads = vi
    .mocked(call)
    .mock.calls.filter(([name]) => name === "timeline").length;
  expect(screen.getByText("正在处理").closest("article")).toBeNull();
  send(1, body);
  const pending = (await screen.findByText(body)).closest("article")!;
  expect(pending.querySelector(".body")?.textContent).toBe(body);
  send(3, body, [table]);
  const grid = await within(pending).findByRole("table");
  await within(grid).findByText("乙");
  fireEvent.click(within(grid).getByRole("button", { name: "绝对值" }));
  expect(within(grid).getAllByRole("row")[1].textContent).toBe("乙1");
  send(2, "过期帧");
  const larger = { ...table, layout: { ...table.layout, rows: [...table.layout.rows, ["丙", "3"]] } };
  send(4, body, [larger, steps]);
  await within(grid).findByText("丙");
  const detail = await within(pending).findByRole("button", { name: "检查平衡点" });
  fireEvent.click(within(pending).getByText("检查平衡点"));
  expect(detail.getAttribute("aria-expanded")).toBe("true");
  expect(
    vi.mocked(call).mock.calls.filter(([name]) => name === "timeline"),
  ).toHaveLength(priorReads);
  finish(body, [larger, steps]);
  await waitFor(() => expect(pending.id).toBe("msg-11"));
  expect(detail.getAttribute("aria-expanded") === "true" && detail.isConnected && grid.isConnected).toBe(true);
  expect(within(grid).getAllByRole("row")[1].textContent).toBe("乙1");
  send(2, "迟到");
  await within(pending).findByText(body, {}, { timeout: 3000 });
  expect(screen.queryByText("迟到")).toBeNull();
});

it("快速完成后和重新打开记录时都直接显示全文", async () => {
  const { send, finish, data } = boot([]);
  await screen.findByText("本地核心已连接");
  send(1, body, [table]);
  data.messages = [question];
  finish(body, [table]);
  await waitFor(() => expect(document.querySelector("#msg-11")).not.toBeNull());
  const text = document.querySelector("#msg-11 .body")!;
  expect(text.textContent).toBe(body);
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  fireEvent.click(await screen.findByRole("button", { name: "返回对话" }));
  expect(screen.getByText(body)).toBeTruthy();
  expect(document.querySelectorAll("#msg-11")).toHaveLength(1);
});

it("重连恢复半条答复，中断保留已收到部分，同一问题重试从新正文开始", async () => {
  const { data, emit, send, finish } = boot([question], {
    question: 10,
    seq: 8,
    body: "此前收到三行",
    components: [steps],
  });
  await screen.findByText("此前收到三行");
  data.streams = [];
  data.messages = [
    {
      ...question,
      status: "失败",
      detail: {
        error: "连接中断",
        partial: { body: "此前收到三行", components: [steps] },
      },
    },
  ];
  emit("timeline", {});
  await screen.findByText("回答中断");
  expect(screen.getByText("此前收到三行")).toBeTruthy();
  expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
  data.messages = [question];
  data.streams = [{ question: 10, seq: 9, body: "", components: [] }];
  send(9, "");
  emit("timeline", {});
  await screen.findByText("正在处理");
  expect(screen.queryByText("此前收到三行")).toBeNull();
  send(10, "重新作答");
  await screen.findByText("重新作答");
  finish("重新作答", []);
  await waitFor(() =>
    expect(document.querySelector("#msg-11 .body")?.textContent).toBe(
      "重新作答",
    ),
  );
  expect(screen.getAllByRole("article")).toHaveLength(1);
});

it("减少动态效果时立即显示每份快照，仍在接收下一批正文和组件", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const { send, finish } = boot([question]);
  await screen.findByText("正在处理");
  send(1, "半条", [steps]);
  const pending = (await screen.findByText("半条")).closest("article")!;
  expect(await within(pending).findByText("半条")).toBeTruthy();
  expect(await within(pending).findByText("检查平衡点")).toBeTruthy();
  send(2, body, [steps, table]);
  expect(await within(pending).findByText(body)).toBeTruthy();
  expect(within(pending).getAllByRole("row")).toHaveLength(3);
  finish(body, [steps, table]);
  await waitFor(() => expect(pending.id).toBe("msg-11"));
});

it("在其他页面完成的回答打开时直接显示全文，迟到的帧不会重播已完成消息", async () => {
  const { send, finish } = boot([question]);
  await screen.findByText("正在处理");
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  const back = await screen.findByRole("button", { name: "返回对话" });
  send(1, body, [table]);
  finish(body, [table]);
  await waitFor(() =>
    expect(
      vi.mocked(call).mock.calls.filter(([method]) => method === "timeline"),
    ).toHaveLength(2),
  );
  send(2, "迟到的帧");
  fireEvent.click(back);
  expect(screen.getByText(body)).toBeTruthy();
  expect(screen.queryByText("迟到的帧")).toBeNull();
});

it.each(["展开更早的记录", "定位旧记录"])(
  "%s 后重试百条之前的问题，在原问题旁接收回复并定位到最终答复",
  async (mode) => {
    const original = Element.prototype.scrollIntoView;
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      let complete!: (value: { reply_id: number }) => void;
      const messages = [
        { ...question, status: "失败", detail: { error: "网络暂时中断" } },
        ...Array.from({ length: 110 }, (_, i) => ({
          ...question,
          id: i + 11,
          status: "完成",
          body: "历史记录 " + (i + 11),
        })),
      ];
      const { data, emit, send, reminder } = boot(
        messages,
        undefined,
        (method, params, db) => {
          if (method === "timeline") {
            const end = typeof params.at === "number" ? params.at : Infinity;
            const range = db.messages.filter((m) => m.id <= end);
            const page = range.slice(-100);
            return {
              ...db,
              messages: page,
              older: range.length > 100,
              newer: end < db.messages.at(-1)!.id,
              items: [{ id: "course#8", state: "跟进", last_message: 10 }],
              streams: page.some((m) => m.id === 10 && m.status === "发送中")
                ? db.streams
                : [],
            };
          }
          if (method === "chat.retry") {
            db.messages[0] = { ...question };
            return new Promise((resolve) => {
              complete = resolve;
            });
          }
        },
      );
      fireEvent.change(await screen.findByRole("textbox", {name:"消息"}), {target:{value:"查看连续对话"}});
  fireEvent.click(screen.getByRole("button", {name:"发送"}));
      await screen.findByText("历史记录 120");
      if (mode === "定位旧记录") {
        reminder(10, "course#8");
      } else {
        fireEvent.click(screen.getByRole("button", { name: "更早的记录" }));
      }
      fireEvent.click(await screen.findByRole("button", { name: "重试" }));
      data.streams = [{ question: 10, seq: 1, body: "", components: [] }];
      emit("timeline", {});
      await screen.findByText("正在处理");
      send(2, "继续处理", [steps]);
      const partial = (await screen.findByText("继续处理")).closest("article")!;
      expect(partial.previousElementSibling?.id).toBe("msg-10");
      expect(await within(partial).findByText("检查平衡点")).toBeTruthy();
      data.streams = [];
      data.messages[0] = { ...question, status: "完成" };
      data.messages.push({
        ...question,
        role: "云仪",
        status: "完成",
        id: 121,
        reply_to: 10,
        body: "继续处理完毕",
        detail: { components: [steps] },
      });
      complete({ reply_id: 121 });
      emit("timeline", {});
      await screen.findByText("继续处理完毕");
      expect(
        document.querySelector("#msg-121")?.classList.contains("highlight"),
      ).toBe(true);
      expect(document.querySelector("#reply-in-progress-10")).toBeNull();
      expect(scroll.mock.contexts).toContain(
        document.querySelector("#msg-121"),
      );
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  },
);
