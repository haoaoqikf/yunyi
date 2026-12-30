// @vitest-environment jsdom
import type { SettingsData } from "../src/contracts/provider";
import type { Surface } from "../src/contracts/conversation";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConfigSurface } from "../src/ConfigSurface";
import Preferences from "../src/Preferences";

vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const secret: Surface = {
  id: "config:1",
  kind: "config",
  origin: "model",
  message: 7,
  payload: {
    item: "github_token",
    label: "GitHub 只读凭据",
    action: "configure",
    form_type: "secret",
    fields: ["GitHub 只读凭据"],
    options: [],
    hint: "限定到该仓库的只读令牌",
    filled: false,
    note: "",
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
  created: "2026-12-01 10:00:00",
  decided: null,
};

const settings: SettingsData = { providers: [], default: null };

it("凭据只经安全输入框提交，值不进入对话", async () => {
  const act = vi.fn(async () => {});
  render(<ConfigSurface surface={secret} act={act} busy={false} />);
  const input = screen.getByLabelText("GitHub 只读凭据") as HTMLInputElement;
  expect(input.type).toBe("password");
  fireEvent.change(input, { target: { value: "ghp_secret" } });
  fireEvent.click(screen.getByText("保存"));
  await waitFor(() =>
    expect(act).toHaveBeenCalledWith("submit", {
      value: "ghp_secret",
      via: "secret",
    }),
  );
});

it("文本配置按 Enter 提交且不吞掉中文输入法的组合键", () => {
  const act = vi.fn(async () => {});
  render(<ConfigSurface surface={secret} act={act} busy={false} />);
  const input = screen.getByLabelText("GitHub 只读凭据");
  fireEvent.change(input, { target: { value: "fixture-key" } });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  expect(act).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(act).toHaveBeenCalledOnce();
  expect(act).toHaveBeenCalledWith("submit", { value: "fixture-key", via: "secret" });
});

it("Enter 不能提交空值、忙碌配置或没有保存操作的配置", () => {
  const act = vi.fn(async () => {});
  const { rerender } = render(<ConfigSurface surface={secret} act={act} busy={false} />);
  const input = screen.getByLabelText("GitHub 只读凭据");
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.change(input, { target: { value: "fixture-key" } });
  rerender(<ConfigSurface surface={secret} act={act} busy />);
  fireEvent.keyDown(input, { key: "Enter" });
  rerender(<ConfigSurface surface={{ ...secret, actions: [{ id: "cancel", style: "quiet" }] }}
    act={act} busy={false} />);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(act).not.toHaveBeenCalled();
});

it("目录类配置走普通提交", async () => {
  const act = vi.fn(async () => {});
  render(
    <ConfigSurface
      surface={{
        ...secret,
        payload: {
          ...secret.payload,
          item: "local_workspace",
          label: "本地工作目录",
          form_type: "path",
        },
      }}
      act={act}
      busy={false}
    />,
  );
  fireEvent.change(screen.getByLabelText("本地工作目录"), {
    target: { value: "C:\\notes" },
  });
  fireEvent.click(screen.getByText("保存"));
  await waitFor(() =>
    expect(act).toHaveBeenCalledWith("submit", {
      value: "C:\\notes",
      via: "form",
    }),
  );
});

it("已完成或已过期的实例保留结果且不可再操作", () => {
  render(
    <ConfigSurface
      surface={{
        ...secret,
        state: "已过期",
        outcome: "已过期",
        phase: "settled",
        actions: [],
        payload: { ...secret.payload, filled: true },
      }}
      act={vi.fn(async () => {})}
      busy={false}
    />,
  );
  expect(screen.getByText("已过期")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("取消把待确认的实例置为已取消", async () => {
  const act = vi.fn(async () => {});
  render(<ConfigSurface surface={secret} act={act} busy={false} />);
  fireEvent.click(screen.getByText("取消"));
  await waitFor(() => expect(act).toHaveBeenCalledWith("cancel"));
});

it("核心不可用时设置页仍显示缓存的模型配置与重试", () => {
  const retry = vi.fn();
  render(
    <Preferences
      open
      appearance="system"
      changeAppearance={() => {}}
      settings={settings}
      refresh={async () => {}}
      connection="offline"
      retry={retry}
      onClose={() => {}}
    />,
  );
  expect(screen.getByText(/本地核心未连接/)).toBeTruthy();
  expect(screen.getByText("供应商管理")).toBeTruthy();
  fireEvent.click(screen.getByText("重新连接"));
  expect(retry).toHaveBeenCalled();
});

it("设置页不再提供其他配置入口", () => {
  render(
    <Preferences
      open
      appearance="system"
      changeAppearance={() => {}}
      settings={settings}
      refresh={async () => {}}
      connection="ready"
      retry={() => {}}
      onClose={() => {}}
    />,
  );
  expect(screen.getByText("供应商管理")).toBeTruthy();
  for (const label of ["授权目录", "授权仓库", "只读凭据", "独立 ACP 适配器路径"]) {
    expect(screen.queryByLabelText(label)).toBeNull();
  }
  expect(screen.queryByText("记忆与记录")).toBeNull();
  expect(screen.queryByText("关注事项")).toBeNull();
});

it("首次离线时不声称已缓存模型配置，外观仍可调整", () => {
  const changeAppearance = vi.fn();
  render(<Preferences open appearance="system" changeAppearance={changeAppearance}
    settings={null} refresh={async () => {}} connection="offline" retry={() => {}} onClose={() => {}} />);
  expect(screen.getByText("本地核心未连接。")).toBeTruthy();
  expect(screen.queryByText(/上次读取/)).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "外观" }), { target: { value: "dark" } });
  expect(changeAppearance).toHaveBeenCalledWith("dark");
});

it("模型配置读取失败时在设置内重读，缓存模型不可误改", () => {
  const refresh = vi.fn(async () => {});
  render(<Preferences open appearance="system" changeAppearance={() => {}}
    settings={settings} refresh={refresh} settingsReadFailed connection="ready" retry={() => {}} onClose={() => {}} />);
  expect(screen.getByText("模型配置读取失败，当前显示上次读取的配置。")).toBeTruthy();
  expect(screen.getByRole("button", { name: "添加供应商" }).closest("fieldset")?.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "重新读取模型配置" }));
  expect(refresh).toHaveBeenCalledOnce();
  expect(screen.queryByText(/编程执行器/)).toBeNull();
});
