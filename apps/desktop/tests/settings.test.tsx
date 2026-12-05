// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Settings } from "../src/Settings";
import { call, type SettingsData } from "../src/client";
vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const settings: SettingsData = {
  default: null,
  providers: [],
};

it("保存预设前，当前问答仅展示已有供应商", async () => {
  render(<Settings data={settings} refresh={async () => {}} />);
  expect(screen.queryByText("DeepSeek 官方")).toBeNull();
  fireEvent.click(screen.getByText("添加供应商"));
  fireEvent.change(screen.getByLabelText("供应商预设"), { target: { value: "DeepSeek 官方" } });
  fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "deepseek-flash" } });
  expect(screen.getByLabelText("上下文窗口")).toHaveProperty("value", "256");
  fireEvent.change(screen.getByLabelText("最大输出（Token）"), { target: { value: "8192" } });
  fireEvent.click(screen.getByText("保存供应商"));
  await waitFor(() => expect(call).toHaveBeenCalledWith("provider.save", expect.objectContaining({
    config: { name: "DeepSeek 官方", api: "openai", base_url: "https://api.deepseek.com",
      models: [{ id: "deepseek-flash", context_window: 262144, max_output_tokens: 8192, image_input: "unknown" }] },
  })));
  await screen.findByText("已保存供应商");
  expect(call).not.toHaveBeenCalledWith("provider.select", expect.anything());
});

it("测试草稿可使用百万单位，且不会保存", async () => {
  render(<Settings data={settings} refresh={async () => {}} />);
  fireEvent.click(screen.getByText("添加供应商"));
  fireEvent.change(screen.getByLabelText("供应商预设"), { target: { value: "OpenCode Go" } });
  fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "m1" } });
  fireEvent.change(screen.getByLabelText("单位"), { target: { value: "M" } });
  fireEvent.change(screen.getByLabelText("上下文窗口"), { target: { value: "1" } });
  fireEvent.click(screen.getByText("测试连接"));
  await screen.findByText("连接成功");
  expect(call).toHaveBeenCalledWith("provider.test", expect.objectContaining({
    config: expect.objectContaining({ models: [{ id: "m1", context_window: 1_000_000, image_input: "unknown" }] }),
  }));
  expect(call).not.toHaveBeenCalledWith("provider.save", expect.anything());
});

it("当前问答可选择已保存供应商", async () => {
  render(<Settings data={{ ...settings, providers: [{
    id: "p", name: "已有网关", api: "openai", base_url: "https://example.com",
    models: [{ id: "m", context_window: 262144 }], has_key: true,
  }] }} refresh={async () => {}} />);
  fireEvent.change(screen.getByLabelText("已配置供应商"), { target: { value: "p" } });
  await screen.findByText("已切换默认模型");
  expect(call).toHaveBeenCalledWith("provider.select", { id: "p", model: "m" });
});

it("保留已有密钥，勾选移除后才在保存时提交清空", async () => {
  render(<Settings data={{ ...settings, providers: [{
    id: "p", name: "已有网关", api: "openai", base_url: "https://example.com",
    models: [{ id: "m", context_window: 262144 }], has_key: true,
  }] }} refresh={async () => {}} />);
  const opener = screen.getByRole("button", { name: "编辑" });
  fireEvent.click(opener);
  const key = screen.getByLabelText<HTMLInputElement>("API 密钥");
  const remove = screen.getByRole<HTMLInputElement>("checkbox", { name: "移除密钥" });
  expect(key.value).toBe("");
  expect(key.type).toBe("password");
  expect(remove.checked).toBe(false);
  fireEvent.click(remove);
  expect(remove.checked).toBe(true);
  expect(key.disabled).toBe(true);
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "保存供应商" }));
  await screen.findByText("已保存供应商");
  expect(call).toHaveBeenCalledWith("provider.save", expect.objectContaining({ id: "p", key: "" }));
  await waitFor(() => expect(document.activeElement).toBe(opener));
});
