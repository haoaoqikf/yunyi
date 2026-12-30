// @vitest-environment jsdom
import type { SettingsData } from "../src/contracts/provider";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Settings } from "../src/Settings";
import { call } from "../src/client";
vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
async function choosePreset(preset: string) {
  const trigger = screen.getByRole("button", {name:/供应商预设/});
  fireEvent.keyDown(trigger,{key:"Enter"});
  fireEvent.click(await screen.findByRole("menuitemradio",{name:preset}));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
}
const settings: SettingsData = {
  default: null,
  providers: [],
};

it("保存预设前，当前问答仅展示已有供应商", async () => {
  render(<Settings data={settings} refresh={async () => {}} />);
  expect(screen.queryByText("DeepSeek 官方")).toBeNull();
  fireEvent.click(screen.getByText("添加供应商"));
  await choosePreset("DeepSeek 官方");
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
  await choosePreset("OpenCode Go");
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

it("没有当前模型时，一键保存并使用刚测试的首个模型", async () => {
  render(<Settings data={settings} refresh={async () => {}} />);
  fireEvent.click(screen.getByText("添加供应商"));
  await choosePreset("DeepSeek 官方");
  fireEvent.change(screen.getByLabelText("API 密钥"), { target: { value: "fixture-key" } });
  fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "first-model" } });
  fireEvent.click(screen.getByRole("button", { name: "添加模型" }));
  fireEvent.change(screen.getAllByLabelText("模型 ID")[1], { target: { value: "untested-second" } });
  fireEvent.click(screen.getByText("测试连接"));
  await screen.findByText("连接成功");
  expect(call).not.toHaveBeenCalledWith("provider.save", expect.anything());

  fireEvent.change(screen.getByLabelText("API 密钥"), { target: { value: "new-fixture-key" } });
  expect(screen.queryByText("连接成功")).toBeNull();
  expect(screen.queryByRole("button", { name: "保存并设为当前" })).toBeNull();
  fireEvent.click(screen.getByText("测试连接"));
  fireEvent.click(await screen.findByRole("button", { name: "保存并设为当前" }));
  await screen.findByText("已保存并设为当前模型：first-model");
  expect(call).toHaveBeenCalledWith("provider.save", expect.objectContaining({
    active_model: "first-model", key: "new-fixture-key",
  }));
  expect(call).not.toHaveBeenCalledWith("provider.select", expect.anything());
});

it("已有当前模型时，测试和保存另一家不改变当前选择", async () => {
  render(<Settings data={{
    default: { id: "p", model: "current-model" },
    providers: [{ id: "p", name: "已有网关", api: "openai", base_url: "https://example.com",
      models: [{ id: "current-model", context_window: 262144 }], has_key: true }],
  }} refresh={async () => {}} />);
  fireEvent.click(screen.getByText("添加供应商"));
  await choosePreset("DeepSeek 官方");
  fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "other-model" } });
  fireEvent.click(screen.getByText("测试连接"));
  await screen.findByText("连接成功");
  fireEvent.click(screen.getByRole("button", { name: "保存供应商" }));
  await screen.findByText("已保存供应商");
  expect(vi.mocked(call).mock.calls.find(([method]) => method === "provider.save")?.[1])
    .not.toHaveProperty("active_model");
  expect(call).not.toHaveBeenCalledWith("provider.select", expect.anything());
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

it("供应商已保存但刷新失败时明确告知，关闭编辑避免重复保存", async () => {
  const refresh = vi.fn(async () => { throw Error("fixture refresh failed"); });
  render(<Settings data={settings} refresh={refresh} />);
  fireEvent.click(screen.getByText("添加供应商"));
  await choosePreset("DeepSeek 官方");
  fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "demo" } });
  fireEvent.click(screen.getByText("保存供应商"));
  await screen.findByText(/已保存供应商。列表尚未更新/);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(vi.mocked(call).mock.calls.filter(([method]) => method === "provider.save")).toHaveLength(1);
});

it("重复模型 ID 在对应行提示，不把无效配置交给核心", async () => {
  render(<Settings data={settings} refresh={async () => {}} />);
  fireEvent.click(screen.getByText("添加供应商"));
  await choosePreset("DeepSeek 官方");
  fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "same" } });
  fireEvent.click(screen.getByRole("button", { name: "添加模型" }));
  const duplicate = screen.getAllByLabelText("模型 ID")[1];
  fireEvent.change(duplicate, { target: { value: "same " } });
  fireEvent.click(screen.getByText("保存供应商"));
  expect((await screen.findByRole("alert")).textContent).toContain("模型 ID 已存在");
  expect(document.activeElement).toBe(duplicate);
  expect(call).not.toHaveBeenCalled();
});

it("切换上下文单位不替用户悄悄取整", async () => {
  render(<Settings data={settings} refresh={async () => {}} />);
  fireEvent.click(screen.getByText("添加供应商"));
  await choosePreset("DeepSeek 官方");
  fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "plain" } });
  fireEvent.change(screen.getByLabelText("上下文窗口"), { target: { value: "8.0001" } });
  fireEvent.change(screen.getByLabelText("单位"), { target: { value: "M" } });
  fireEvent.click(screen.getByText("保存供应商"));
  expect((await screen.findByRole("alert")).textContent).toContain("至少 8192 个完整 Token");
  expect(call).not.toHaveBeenCalled();
});

it("空模型 ID 用可聚焦的内联提示，输出说明关联到字段", async () => {
  render(<Settings data={settings} refresh={async () => {}} />);
  fireEvent.click(screen.getByText("添加供应商"));
  await choosePreset("自定义");
  fireEvent.change(screen.getByLabelText("显示名称"),{target:{value:"演示供应商"}});
  fireEvent.change(screen.getByLabelText("API 地址"),{target:{value:"https://example.test"}});
  const model = screen.getByLabelText("模型 ID");
  const output = screen.getByLabelText("最大输出（Token）");
  expect(output.getAttribute("aria-describedby")).toBe(screen.getByText("留空则使用供应商默认值。").id);
  fireEvent.click(screen.getByRole("button",{name:"测试连接"}));
  const error = await screen.findByRole("alert");
  expect(error.textContent).toBe("请填写模型 ID。");
  expect(model.getAttribute("aria-describedby")).toBe(error.id);
  expect(model.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(model);
  expect(call).not.toHaveBeenCalled();
  fireEvent.change(model,{target:{value:"demo-model"}});
  expect(screen.queryByRole("alert")).toBeNull();
});
