// @vitest-environment jsdom
import type { ChatMessage } from "../src/contracts/conversation";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { render } from "./render";
import { afterEach, expect, it, vi } from "vitest";
import App from "../src/App";
import { call } from "../src/client";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));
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
  localStorage.clear();
  delete document.documentElement.dataset.appearance;
});

const saved: ChatMessage = {
  id: 7,
  body: "预览文字",
  created: "2026-12-01 00:00:00",
  status: "完成",
  role: "云仪",
  item: null,




  detail: {},
};
const empty = { messages: [], items: [], memories: [], tasks: [] };

it("先允许输入并恢复快照，核心就绪后对齐原消息并延迟读取设置", async () => {
  let ready!: (status: unknown) => void;
  vi.mocked(invoke).mockImplementation(async (action) =>
    action === "startup_snapshot" ? [saved] : undefined,
  );
  vi.mocked(call).mockImplementation(async (method) => {
    if (method === "status")
      return new Promise((resolve) => {
        ready = resolve;
      });
    if (method === "timeline")
      return { ...empty, messages: [{ ...saved, body: "数据库全文" }] };
    return {
      providers: [],
      default: null,
      github: { repo: "", has_key: false },
      adapter: "",
    };
  });
  render(<App />);
  const editor = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "消息",
  });
  const send = screen.getByRole<HTMLButtonElement>("button", { name: "发送" });
  fireEvent.change(editor, { target: { value: "输入中的草稿" } });
  expect(send.disabled).toBe(true);
  expect(screen.queryByText("今天想做什么？")).toBeNull();
  // jsdom 没有布局。占位和正文给出不同高度，验证冷启动按加载后的正文定位。
  const thread = document.querySelector<HTMLElement>(".thread")!;
  Object.defineProperty(thread, "scrollHeight", {
    get: () => thread.textContent?.includes("预览文字") ? 840 : 20,
  });
  const article = (await screen.findByText("预览文字", {}, { timeout: 4000 })).closest("article");
  await waitFor(() => expect(thread.scrollTop).toBe(840));
  expect(
    vi.mocked(call).mock.calls.some(([method]) => method === "settings"),
  ).toBe(false);
  await act(async () => ready({ ready: true }));
  expect((await screen.findByText("数据库全文")).closest("article")).toBe(
    article,
  );
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "发送" }).disabled).toBe(false));
  expect(screen.getAllByRole("button", { name: "设置" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  fireEvent.change(await screen.findByRole("combobox", { name: "外观" }), {
    target: { value: "dark" },
  });
  expect(document.documentElement.dataset.appearance).toBe("dark");
  await waitFor(() =>
    expect(
      vi.mocked(call).mock.calls.some(([method]) => method === "settings"),
    ).toBe(true),
  );
  fireEvent.click(screen.getByRole("button", { name: "返回对话" }));
  expect(screen.getByRole("textbox", { name: "消息" })).toBe(editor);
  expect(editor.value).toBe("输入中的草稿");
});

it("连接中断保留草稿，重连后空态有依据且连按只发送一次", async () => {
  let sent!: () => void;
  let online = false;
  vi.mocked(invoke).mockResolvedValue(null);
  vi.mocked(call).mockImplementation(async (method) => {
    if (method === "status" && !online) throw Error("无法连接");
    if (method === "timeline") return empty;
    if (method === "chat.send")
      return new Promise((resolve) => {
        sent = () => resolve({});
      });
    return {};
  });
  render(<App />);
  const editor = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "消息",
  });
  fireEvent.change(editor, { target: { value: "待发送草稿" } });
  expect(await screen.findByText("无法连接")).toBeTruthy();
  expect(screen.queryByText("今天想做什么？")).toBeNull();
  online = true;
  fireEvent.click(screen.getByRole("button", { name: "重新连接" }));
  expect(await screen.findByText("今天想做什么？")).toBeTruthy();
  expect(editor.value).toBe("待发送草稿");
  const composer = editor.closest("form")!;
  fireEvent.keyDown(editor, { key: "Enter", isComposing: true });
  expect(
    vi.mocked(call).mock.calls.filter(([method]) => method === "chat.send"),
  ).toHaveLength(0);
  fireEvent.submit(composer);
  fireEvent.submit(composer);
  await waitFor(() => expect(
    vi.mocked(call).mock.calls.filter(([method]) => method === "chat.send"),
  ).toHaveLength(1));
  await act(async () => sent());
});

it("在设置中点击系统提醒时，回到对应对话并保留草稿", async () => {
  vi.mocked(invoke).mockResolvedValue(null);
  vi.mocked(call).mockImplementation(async (method) => {
    if (method === "timeline") return { ...empty, messages: [saved] };
    if (method === "settings")
      return {
        providers: [],
        default: null,
      };
    return {};
  });
  render(<App />);
  const savedArticle = (await screen.findByText(saved.body)).closest(
    "article",
  )!;
  savedArticle.scrollIntoView = vi.fn();
  const editor = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "消息",
  });
  fireEvent.change(editor, { target: { value: "保留草稿" } });
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  await screen.findByRole("button", { name: "返回对话" });
  const reminder = vi
    .mocked(listen)
    .mock.calls.find(([event]) => event === "open-reminder")![1];
  await act(async () =>
    reminder({
      event: "open-reminder",
      id: 1,
      payload: { message: saved.id, item: "demo/course#42" },
    }),
  );
  expect(savedArticle.classList.contains("highlight")).toBe(true);
  expect(savedArticle.scrollIntoView).toHaveBeenCalled();
  expect(editor.value).toBe("保留草稿");
});

it("视野外的待确认配置可定位，进入视野后收起入口", async () => {
  let observe!: IntersectionObserverCallback;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { observe = callback; }
    observe() {}
    disconnect() {}
  });
  vi.mocked(invoke).mockResolvedValue(null);
  vi.mocked(call).mockImplementation(async (method) => {
    if (method === "timeline")
      return {
        ...empty,
        surfaces: [
          {
            id: "config:1",
            kind: "config",
            origin: "model",
            message: null,
            payload: {
              item: "github_token",
              label: "GitHub 只读凭据",
              form_type: "secret",
            },
            state: "待确认",
            outcome: null,
            phase: "pending",
            revision: 1,
            actions: [
              { id: "submit", style: "primary" },
              { id: "cancel", style: "quiet" },
            ],
            container: "inline",
            created: "今天",
            decided: null,
          },
        ],
      };
    return {};
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "1 项等待你的确认" }));
  const destination = document.getElementById("pending-config:1")!;
  destination.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByRole("button", { name: "GitHub 只读凭据" }));
  await waitFor(() => expect(destination.scrollIntoView).toHaveBeenCalled());
  expect(document.activeElement).toBe(destination);
  const bounds = destination.getBoundingClientRect();
  act(() => observe([{
    target: destination, isIntersecting: true, intersectionRatio: 1,
    boundingClientRect: bounds, intersectionRect: bounds, rootBounds: bounds, time: 0,
  }], {} as IntersectionObserver));
  expect(screen.queryByText("1 项等待你的确认")).toBeNull();
});

it("动作响应直接替换实例，不重新读取整页时间线", async () => {
  const question = { ...saved, role: "用户", body: "写一个文件", status: "等待授权" };
  const pendingSurface = {
    id: "approval:1:call_1",
    kind: "approval",
    origin: "client",
    message: question.id,
    payload: { tool_name: "write_file", target: "笔记.md" },
    state: "待确认",
    outcome: null,
    phase: "pending" as const,
    revision: 1,
    actions: [
      { id: "allow", style: "primary" as const },
      { id: "deny", style: "quiet" as const },
    ],
    container: "inline",
    created: "今天",
    decided: null,
  };
  vi.mocked(invoke).mockResolvedValue(null);
  vi.mocked(call).mockImplementation(async (method) => {
    if (method === "timeline")
      return { ...empty, messages: [question], surfaces: [pendingSurface] };
    if (method === "surface.act")
      return {
        applied: true,
        surface: {
          ...pendingSurface,
          state: "允许",
          outcome: "执行完成",
          phase: "settled" as const,
          revision: 2,
          actions: [],
          decided: "今天",
        },
      };
    return {};
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "允许一次" }));
  expect(await screen.findByText("已允许")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "允许一次" })).toBeNull();
  const timelineCalls = vi
    .mocked(call)
    .mock.calls.filter(([method]) => method === "timeline");
  expect(timelineCalls).toHaveLength(1);
});

it("执行进度事件只更新已知实例，不重新读取整页时间线", async () => {
  const question = { ...saved, role: "用户", body: "看看事项", status: "完成" };
  const run = {
    id: "run:3",
    kind: "run",
    origin: "client",
    message: question.id,
    payload: { state: "执行中", calls: 0, step: "" },
    state: "待确认",
    outcome: null,
    phase: "pending" as const,
    revision: 2,
    actions: [],
    container: "inline",
    created: "今天",
    decided: null,
  };
  let steps: Array<{ seq: number; title: string; state: string }> = [];
  vi.mocked(invoke).mockResolvedValue(null);
  vi.mocked(call).mockImplementation(async (method) => {
    if (method === "timeline")
      return { ...empty, messages: [question], surfaces: [run] };
    if (method === "runs.inspect")
      return {workScene: {root: question.id, title: "看看事项", messages: [question],
        progress: [{question: question.id, state: "running", steps}], streams: []}};
    return {};
  });
  render(<App />);
  fireEvent.change(await screen.findByRole("textbox", {name:"消息"}), {target:{value:"查看工作现场"}});
  fireEvent.click(screen.getByRole("button", {name:"发送"}));
  expect(await screen.findByRole("heading", { name: "任务执行" })).toBeTruthy();
  steps = [{seq: 1, title: "list_items", state: "完成"}];

  const handler = vi
    .mocked(listen)
    .mock.calls.find(([event]) => event === "core-event")![1] as (event: {
    payload: unknown;
  }) => void;
  await act(async () =>
    handler({
      payload: {
        version: 1,
        kind: "event",
        name: "surface.updated",
        data: {
          surface: {
            ...run,
            revision: 3,
            payload: { ...run.payload, calls: 1, step: "list_items" },
          },
        },
      },
    }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "查看执行步骤（1）" }));
  expect(await screen.findByText(/查看关注事项/)).toBeTruthy();

  // 未知实例直接丢弃：翻走的历史实例不该被事件吸回屏幕。
  await act(async () =>
    handler({
      payload: {
        version: 1,
        kind: "event",
        name: "surface.updated",
        data: { surface: { ...run, id: "run:99", revision: 1 } },
      },
    }),
  );
  // Give the work scene’s refresh debounce time to catch an unintended invalidation.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
  expect(screen.queryAllByRole("heading", { name: "任务执行" })).toHaveLength(1);
  expect(vi.mocked(call).mock.calls.filter(([method]) => method === "runs.inspect")).toHaveLength(2);
  const timelineCalls = vi
    .mocked(call)
    .mock.calls.filter(([method]) => method === "timeline");
  expect(timelineCalls).toHaveLength(1);
});

it("弹窗按到达顺序排队，重开时不在快照里自动弹出", async () => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
  const question = { ...saved, role: "用户", body: "配置凭据", status: "完成" };
  const modal = (id: string, label: string) => ({
    id,
    kind: "config",
    origin: "model",
    message: question.id,
    container: "modal" as const,
    payload: { item: "github_token", label, form_type: "secret" },
    state: "待确认",
    outcome: null,
    phase: "pending" as const,
    revision: 1,
    actions: [
      { id: "submit", style: "primary" as const },
      { id: "cancel", style: "quiet" as const },
    ],
    created: "今天",
    decided: null,
  });
  vi.mocked(invoke).mockResolvedValue(null);
  vi.mocked(call).mockImplementation(async (method) => {
    if (method === "timeline")
      return {
        ...empty,
        messages: [question],
        surfaces: [modal("config:old", "快照里的凭据")],
      };
    return {};
  });
  render(<App />);
  expect(await screen.findByText("这项配置需要单独填写。")).toBeTruthy();
  // 快照里已有的弹窗实例不自动弹出，只在原位留占位。
  expect(screen.queryByRole("dialog")).toBeNull();

  const handler = vi
    .mocked(listen)
    .mock.calls.find(([event]) => event === "core-event")![1] as (event: {
    payload: unknown;
  }) => void;
  const push = (surface: unknown) =>
    handler({
      payload: { version: 1, kind: "event", name: "surface.updated", data: { surface } },
    });
  await act(async () => push(modal("config:a", "凭据 A")));
  expect(await screen.findByRole("dialog")).toBeTruthy();
  expect(screen.getByLabelText("凭据 A")).toBeTruthy();

  await act(async () => push(modal("config:b", "凭据 B")));
  expect(screen.queryByLabelText("凭据 B")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  expect(await screen.findByLabelText("凭据 B")).toBeTruthy();
  expect(
    vi.mocked(call).mock.calls.filter(([method]) => method === "surface.act"),
  ).toHaveLength(0);
});
