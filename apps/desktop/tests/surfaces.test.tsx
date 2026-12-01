// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApprovalSurface } from "../src/ApprovalSurface";
import type { Surface } from "../src/client";

vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));

import { call } from "../src/client";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const pending: Surface = {
  id: "approval:3:call_1",
  kind: "approval",
  origin: "client",
  message: 7,
  payload: { tool_name: "write_file", target: "笔记.md" },
  state: "待确认",
  created: "2026-12-01 10:00:00",
  decided: null,
  can_decide: true,
};

it("待确认时就地显示目标并允许一次", async () => {
  render(<ApprovalSurface surface={pending} run={(fn) => void fn()} />);
  expect(screen.getByText("write_file")).toBeTruthy();
  expect(screen.getByText("笔记.md")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "允许一次" }));
  await vi.waitFor(() => expect(call).toHaveBeenCalled());
  expect(call).toHaveBeenCalledWith("surface.decide", {
    id: "approval:3:call_1",
    allow: true,
  });
});

it("拒绝走同一个入口", async () => {
  render(<ApprovalSurface surface={pending} run={(fn) => void fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
  await vi.waitFor(() => expect(call).toHaveBeenCalled());
  expect(call).toHaveBeenCalledWith("surface.decide", {
    id: "approval:3:call_1",
    allow: false,
  });
});

it("已决定的实例保留记录但没有按钮", () => {
  render(
    <ApprovalSurface
      surface={{
        ...pending,
        state: "拒绝",
        outcome: "已拒绝本次操作",
        can_decide: false,
      }}
      run={(fn) => void fn()}
    />,
  );
  expect(screen.getByText("write_file")).toBeTruthy();
  expect(screen.getByText("已拒绝本次操作")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("核心判定不可操作时不显示按钮", () => {
  render(
    <ApprovalSurface
      surface={{ ...pending, state: "已中断", can_decide: false }}
      run={(fn) => void fn()}
    />,
  );
  expect(screen.getByText("已中断")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
