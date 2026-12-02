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
import { listen } from "@tauri-apps/api/event";
import App from "../src/App";
import {
  call,
  type ChatMessage,
  type ReplyComponent,
  type ReplySnapshot,
  type TimelineData,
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
  created: "今天",
  item: null,
  detail: {},
  reminder: null,
  rule: null,
  feedback: null,
  event_url: null,
};
const table: ReplyComponent = {
  type: "comparison",
  title: "实验数据",
  columns: ["编号", "绝对值"],
  rows: [
    ["甲", "2"],
    ["乙", "1"],
  ],
};
const steps: ReplyComponent = {
  type: "steps",
  title: "检查步骤",
  items: [{ label: "检查平衡点", detail: "此处加速度为零" }],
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
    streaming,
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
  render(<App />);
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
  function finish(body: string, components: ReplyComponent[]) {    data.streaming = undefined;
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
it("正文随流分字出现，表行与步骤在同一消息增量展示，确认后保留控件状态", async () => {
  const legacy = {
    ...question,
    id: 1,
    status: "完成",
    body: "课堂记录",
    detail: { classroom: { origin: "physics", message: 1 } },
  };
  const { send, finish } = boot([legacy, question]);
  await screen.findByText("生成中");
  expect(screen.getByText("课堂演练")).toBeTruthy();
  const priorReads = vi
    .mocked(call)
    .mock.calls.filter(([name]) => name === "timeline").length;
  send(1, body);
  const pending = screen.getByText("生成中").closest("article")!;
  const text = pending.querySelector(".body")!;
  await waitFor(() => expect(text.textContent!.length).toBeGreaterThan(0), {
    interval: 5,
  });
  expect(text.textContent!.length).toBeLessThan(body.length);
  send(3, body, [table]);
  const grid = await within(pending).findByRole("table");
  await within(grid).findByText("乙");
  fireEvent.click(within(grid).getByRole("button", { name: "绝对值" }));
  expect(within(grid).getAllByRole("row")[1].textContent).toBe("乙1");
  send(2, "过期帧");
  const larger = { ...table, rows: [...table.rows, ["丙", "3"]] };
  send(4, body, [larger, steps]);
  await within(grid).findByText("丙");
  const detail = (await within(pending).findByText("检查平衡点")).closest(
    "details",
  )!;
  fireEvent.click(within(pending).getByText("检查平衡点"));
  expect(detail.open).toBe(true);
  expect(
    vi.mocked(call).mock.calls.filter(([name]) => name === "timeline"),
  ).toHaveLength(priorReads);
  finish(body, [larger, steps]);
  await waitFor(() => expect(pending.id).toBe("msg-11"));
  expect(detail.open && detail.isConnected && grid.isConnected).toBe(true);
  expect(within(grid).getAllByRole("row")[1].textContent).toBe("乙1");
  send(2, "迟到");
  await within(pending).findByText(body);
  expect(screen.queryByText("迟到")).toBeNull();
});

it("运动场景在生成中可操作，后续组件及完成事件不重置实验", async () => {
  const motion: ReplyComponent = { type: "linear_motion", title: "小车", initial_velocity: 0, acceleration: 2, duration: 4 };
  const { send, finish } = boot([question]);
  await screen.findByText("生成中");
  send(1, "观察小车", [{ ...motion }]);
  const input = await screen.findByRole("spinbutton");
  fireEvent.change(input, { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("加速度倍率"), { target: { value: "2" } });
  expect(screen.getByLabelText("运动读数").textContent).toBe("位移 8 m 速度 8 m/s");
  send(2, "观察小车，再核对公式", [{ ...motion }, steps]);
  await screen.findByText("检查平衡点");
  finish("观察小车，再核对公式", [{ ...motion }, steps]);
  await waitFor(() => expect(document.querySelector("#msg-11")).not.toBeNull());
  expect(input.isConnected).toBe(true);
  expect(screen.getByLabelText("运动读数").textContent).toBe("位移 8 m 速度 8 m/s");
});

it("快速完成前尚未呈现的流也逐字出现，重新打开已完成记录时直接显示全文", async () => {
  const { send, finish, data } = boot([]);
  await screen.findByText("本地核心已连接");
  send(1, body, [table]);
  data.messages = [question];
  finish(body, [table]);
  await waitFor(() => expect(document.querySelector("#msg-11")).not.toBeNull());
  const text = document.querySelector("#msg-11 .body")!;
  await waitFor(() => expect(text.textContent!.length).toBeGreaterThan(0), {
    interval: 5,
  });
  expect(text.textContent!.length).toBeLessThan(body.length);
  await screen.findByText(body);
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
  data.streaming = undefined;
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
  data.streaming = { question: 10, seq: 9, body: "", components: [] };
  send(9, "");
  emit("timeline", {});
  await screen.findByText("生成中");
  expect(screen.queryByText("此前收到三行")).toBeNull();
  send(10, "重新作答");
  await screen.findByText("重新作答");
  finish("重新作答", []);
  await waitFor(() =>
    expect(document.querySelector("#msg-11 .body")?.textContent).toBe(
      "重新作答",
    ),
  );
  expect(screen.getAllByRole("article")).toHaveLength(2);
});

it("减少动态效果时立即显示每份快照，仍在接收下一批正文和组件", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const { send, finish } = boot([question]);
  const pending = (await screen.findByText("生成中")).closest("article")!;
  send(1, "半条", [steps]);
  expect(await within(pending).findByText("半条")).toBeTruthy();
  expect(within(pending).getByText("检查平衡点")).toBeTruthy();
  send(2, body, [steps, table]);
  expect(await within(pending).findByText(body)).toBeTruthy();
  expect(within(pending).getAllByRole("row")).toHaveLength(3);
  finish(body, [steps, table]);
  await waitFor(() => expect(pending.id).toBe("msg-11"));
});

it("在其他页面完成的回答打开时直接显示全文，迟到的帧不会重播已完成消息", async () => {
  const { send, finish } = boot([question]);
  await screen.findByText("生成中");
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
              streaming: page.some((m) => m.id === 10 && m.status === "发送中")
                ? db.streaming
                : undefined,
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
      await screen.findByText("历史记录 120");
      if (mode === "定位旧记录") {
        reminder(10, "course#8");
      } else {
        fireEvent.click(screen.getByRole("button", { name: "更早的记录" }));
      }
      fireEvent.click(await screen.findByRole("button", { name: "重试" }));
      data.streaming = { question: 10, seq: 1, body: "", components: [] };
      emit("timeline", {});
      await screen.findByText("生成中");
      send(2, "继续处理", [steps]);
      const partial = (await screen.findByText("继续处理")).closest("article")!;
      expect(partial.previousElementSibling?.id).toBe("msg-10");
      expect(within(partial).getByText("检查平衡点")).toBeTruthy();
      data.streaming = undefined;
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
