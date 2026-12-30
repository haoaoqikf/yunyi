// @vitest-environment jsdom
import type { TimelineData } from "../src/contracts/conversation";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "./render";
import { afterEach, expect, it, vi } from "vitest";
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
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  },
);

const empty: TimelineData = {
  messages: [],
  memories: [],
  items: [],
  tasks: [],
};

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
});

it("连接核心期间也能打开本地文件选择器，取消后保留文字且可以重选", async () => {
  vi.mocked(call).mockImplementation(() => new Promise(() => {}));
  render(<App />);
  const editor = screen.getByLabelText<HTMLTextAreaElement>("消息");
  fireEvent.change(editor, { target: { value: "帮我核对" } });
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const showPicker = vi.fn();
  picker.showPicker = showPicker;
  const attach = screen.getByLabelText("添加图片或分析文件");
  fireEvent.click(attach);
  expect(showPicker).toHaveBeenCalledTimes(1);
  expect(screen.getByText("正在打开文件选择窗口…")).toBeTruthy();
  fireEvent(picker, new Event("cancel", { bubbles: true }));
  expect(screen.queryByText("正在打开文件选择窗口…")).toBeNull();
  expect(editor.value).toBe("帮我核对");
  fireEvent.click(attach);
  expect(showPicker).toHaveBeenCalledTimes(2);
  fireEvent.change(picker, { target: { files: [new File(["x"], "样本.csv")] } });
  await screen.findByLabelText("移除 样本.csv");
  expect(screen.getByLabelText<HTMLButtonElement>("发送").disabled).toBe(true);
  expect(vi.mocked(call).mock.calls.some(([method]) => method === "chat.send")).toBe(false);
});

it("系统拒绝打开文件选择器时就地提示，下一次点击可重试", async () => {
  vi.mocked(call).mockResolvedValue(empty);
  render(<App />);
  await screen.findByText("本地核心已连接");
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  picker.showPicker = vi.fn().mockImplementationOnce(() => { throw new DOMException("", "NotAllowedError"); });
  const attach = screen.getByLabelText("添加图片或分析文件");
  fireEvent.click(attach);
  expect(screen.getByText(/无法打开文件选择窗口/)).toBeTruthy();
  fireEvent.click(attach);
  expect(picker.showPicker).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/无法打开文件选择窗口/)).toBeNull();
});

it("选择图片后作为附件随消息发送，发送后清空草稿", async () => {
  const requests: { method: string; params: Record<string, unknown> }[] = [];
  vi.mocked(call).mockImplementation(async (method, params = {}) => {
    requests.push({ method, params });
    if (method === "timeline") return empty;
    if (method === "settings") return { providers: [], default: null };
    return { ready: true };
  });
  render(<App />);
  const editor = await screen.findByLabelText("消息");
  await waitFor(() => expect((editor as HTMLTextAreaElement).disabled).toBe(false));

  const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", {
    type: "image/png",
  });
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(picker, { target: { files: [file] } });
  expect(await screen.findByAltText("shot.png")).toBeTruthy();

  fireEvent.click(screen.getByLabelText("发送"));
  await waitFor(() => {
    const sent = requests.find((item) => item.method === "chat.send");
    expect(sent).toBeTruthy();
    const attachments = sent!.params.attachments as {
      name: string;
      content_base64: string;
      media_type: string;
    }[];
    expect(attachments).toHaveLength(1);
    expect(attachments[0].name).toBe("shot.png");
    expect(attachments[0].media_type).toBe("image/png");
    expect(attachments[0].content_base64.length).toBeGreaterThan(0);
    expect(sent!.params.text).toBe("请看这张图片。");
  });
  expect(screen.queryByAltText("shot.png")).toBeNull();
});

it("从剪贴板粘贴截图进入草稿，可逐张移除", async () => {
  vi.mocked(call).mockImplementation(async (method) => {
    if (method === "timeline") return empty;
    if (method === "settings") return { providers: [], default: null };
    return { ready: true };
  });
  render(<App />);
  const editor = await screen.findByLabelText("消息");
  await waitFor(() => expect((editor as HTMLTextAreaElement).disabled).toBe(false));
  const file = new File([new Uint8Array([1])], "粘贴.png", { type: "image/png" });
  fireEvent.paste(editor, { clipboardData: { files: [file], getData: () => "" } });
  expect(await screen.findByAltText("粘贴.png")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("移除 粘贴.png"));
  expect(screen.queryByAltText("粘贴.png")).toBeNull();
});

it("连续粘贴图片时按顺序保留每张图，读完前回车不能发送", async () => {
  vi.mocked(call).mockImplementation(async (method) => {
    if (method === "timeline") return empty;
    if (method === "settings") return { providers: [], default: null };
    return { ready: true };
  });
  const read = FileReader.prototype.readAsDataURL;
  let release: (() => void) | undefined;
  const spy = vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementationOnce(function (this: FileReader, blob) {
    release = () => read.call(this, blob);
  });
  try {
    render(<App />);
    const editor = await screen.findByLabelText("消息");
    await waitFor(() => expect((editor as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.change(editor, { target: { value: "比较两张截图" } });
    for (const name of ["甲.png", "乙.png"]) {
      const file = new File([new Uint8Array([1])], name, { type: "image/png" });
      fireEvent.paste(editor, { clipboardData: { files: [file], getData: () => "" } });
    }
    expect(release).toBeDefined();
    expect((screen.getByRole("button", { name: "发送" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(vi.mocked(call).mock.calls.some(([method]) => method === "chat.send")).toBe(false);
    release!();
    await screen.findByAltText("甲.png");
    await screen.findByAltText("乙.png");
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    const send = vi.mocked(call).mock.calls.find(([method]) => method === "chat.send");
    expect(send?.[1]).toMatchObject({ text: "比较两张截图", attachments: [{ name: "甲.png" }, { name: "乙.png" }] });
  } finally {
    spy.mockRestore();
  }
});
