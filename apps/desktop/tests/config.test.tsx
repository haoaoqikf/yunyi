// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConfigSurface } from "../src/ConfigSurface";
import Preferences from "../src/Preferences";
import type { SettingsData, Surface } from "../src/client";

vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));

import { call } from "../src/client";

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
  created: "2026-12-01 10:00:00",
  decided: null,
  can_decide: true,
};

const settings: SettingsData = { providers: [], default: null };

it("凭据只经安全输入框提交，值不进入对话", async () => {
  render(<ConfigSurface surface={secret} run={(fn) => void fn()} />);
  const input = screen.getByLabelText("GitHub 只读凭据") as HTMLInputElement;
  expect(input.type).toBe("password");
  fireEvent.change(input, { target: { value: "ghp_secret" } });
  fireEvent.click(screen.getByText("保存"));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith("config.secret", {
      id: "config:1",
      value: "ghp_secret",
    }),
  );
});

it("目录类配置走普通提交", async () => {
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
      run={(fn) => void fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText("本地工作目录"), {
    target: { value: "C:\\notes" },
  });
  fireEvent.click(screen.getByText("保存"));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith("config.submit", {
      id: "config:1",
      value: "C:\\notes",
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
        can_decide: false,
        payload: { ...secret.payload, filled: true },
      }}
      run={(fn) => void fn()}
    />,
  );
  expect(screen.getByText("已过期")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("取消把待确认的实例置为已取消", async () => {
  render(<ConfigSurface surface={secret} run={(fn) => void fn()} />);
  fireEvent.click(screen.getByText("取消"));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith("config.cancel", { id: "config:1" }),
  );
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
      offline
      retry={retry}
      onClose={() => {}}
    />,
  );
  expect(screen.getByText(/本地核心未连接/)).toBeTruthy();
  expect(screen.getByText("问答供应商")).toBeTruthy();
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
      offline={false}
      retry={() => {}}
      onClose={() => {}}
    />,
  );
  expect(screen.getByText("问答供应商")).toBeTruthy();
  for (const label of ["授权目录", "授权仓库", "只读凭据", "独立 ACP 适配器路径"]) {
    expect(screen.queryByLabelText(label)).toBeNull();
  }
  expect(screen.queryByText("记忆与记录")).toBeNull();
  expect(screen.queryByText("关注事项")).toBeNull();
});
