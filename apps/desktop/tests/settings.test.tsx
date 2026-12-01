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
import { MemoryPanel } from "../src/MemoryPanel";
import { call, type Api, type SettingsData } from "../src/client";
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
  github: { repo: "", has_key: false },
  adapter: "",
  workspace: "",
};

it.each(["openai", "anthropic"] as Api[])(
  "录入与测试 %s 供应商",
  async (api) => {
    const p = {
      id: "p",
      name: "测试网关",
      api,
      base_url: "https://test.example",
      models: ["m"],
      has_key: true,
    };
    render(
      <Settings
        data={{ ...settings, providers: [p] }}
        refresh={async () => {}}
      />,
    );
    fireEvent.click(screen.getByText("编辑"));
    expect((screen.getByLabelText("API 密钥") as HTMLInputElement).value).toBe(
      "",
    );
    fireEvent.change(screen.getByLabelText("接口类型"), {
      target: { value: api },
    });
    fireEvent.change(screen.getByLabelText("API 密钥"), {
      target: { value: "dummy-secret" },
    });
    fireEvent.click(screen.getByText("保存供应商"));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        "provider.save",
        expect.objectContaining({
          key: "dummy-secret",
          config: expect.objectContaining({ api }),
        }),
      ),
    );
    await waitFor(() =>
      expect(
        (screen.getByLabelText("API 密钥") as HTMLInputElement).value,
      ).toBe(""),
    );
    expect(document.body.textContent).not.toContain("dummy-secret");
    fireEvent.click(screen.getByText("测试连接"));
    await screen.findByText("连接成功");
    fireEvent.click(screen.getByText("设为默认"));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("provider.select", {
        id: "p",
        model: "m",
      }),
    );
  },
);
it("导入默认跳过密钥，预览模型允许修正", async () => {
  vi.mocked(call).mockResolvedValueOnce({
    name: "导入",
    api: "anthropic",
    base_url: "https://test.example",
    models: ["m"],
    has_key: true,
    warning: "",
  });
  render(<Settings data={settings} refresh={async () => {}} />);
  fireEvent.click(screen.getByText("从 Claude Code 导入"));
  const checkbox = (await screen.findByLabelText(
    "复制 API 密钥",
  )) as HTMLInputElement;
  expect(checkbox.checked).toBe(false);
  fireEvent.change(screen.getByLabelText("模型 ID（每行一个）"), {
    target: { value: "custom" },
  });
  fireEvent.click(screen.getByText("确认导入"));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      "provider.save",
      expect.objectContaining({
        copy_key: false,
        config: expect.objectContaining({ models: ["custom"] }),
      }),
    ),
  );
});
it("原对话记忆支持定位来源、纠正和停用", async () => {
  const locate = vi.fn();
  render(
    <MemoryPanel
      memories={[
        {
          id: 1,
          item: "a/b#1",
          source: 4,
          rule: "要求修改时提醒",
          updated: "今天",
          enabled: 1,
        },
      ]}
      item={null}
      run={(fn) => void fn()}
      locate={locate}
    />,
  );
  fireEvent.click(screen.getByText("查看来源"));
  expect(locate).toHaveBeenCalledWith(4);
  fireEvent.click(screen.getByText("停用"));
  expect(call).toHaveBeenCalledWith(
    "memory.save",
    expect.objectContaining({ id: 1, enabled: false }),
  );
  fireEvent.click(screen.getByText("纠正"));
  fireEvent.change(screen.getByLabelText("纠正偏好"), {
    target: { value: "修正" },
  });
  fireEvent.click(screen.getByText("确认保存"));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      "memory.save",
      expect.objectContaining({ id: 1, rule: "修正" }),
    ),
  );
});
