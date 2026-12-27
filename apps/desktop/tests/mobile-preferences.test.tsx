// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Preferences from "../src/Preferences";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  document.querySelector('meta[name="yunyi-client"]')?.remove();
});

const props = {
  open: true,
  appearance: "system" as const,
  changeAppearance: vi.fn(),
  settings: { default: null, providers: [] },
  refresh: vi.fn(async () => {}),
  connection: "ready" as const,
  retry: vi.fn(),
  onClose: vi.fn(),
};

it("Android 构建只呈现设备设置，模型配置留给电脑", () => {
  vi.stubEnv("MODE", "android");
  render(<Preferences {...props} />);
  expect(screen.getByText("模型配置和高风险操作授权在电脑管理。")).toBeTruthy();
  expect(screen.getByRole("button", { name: "解除设备连接" })).toBeTruthy();
  expect(screen.queryByText("添加供应商")).toBeNull();
});

it("桌面仍保留模型配置", () => {
  render(<Preferences {...props} />);
  expect(screen.getByText("添加供应商")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "解除设备连接" })).toBeNull();
});
