// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AgentPanel } from "../src/AgentPanel";
import type { Activity, Approval } from "../src/client";

vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));

import { call } from "../src/client";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const approval: Approval = {
  id: "3:call_1",
  run: 3,
  tool_call_id: "call_1",
  tool_name: "write_file",
  args: '{"path":"笔记.md","content":"结论"}',
  target: "笔记.md",
  state: "待确认",
};

const steps: Activity[] = [
  { run: 3, question: 7, seq: 1, kind: "tool", title: "write_file", state: "执行中" },
];

it("展示待确认操作的目标，并允许一次", async () => {
  render(
    <AgentPanel approvals={[approval]} activity={steps} run={(fn) => void fn()} />,
  );
  expect(screen.getByText("需要确认的操作")).toBeTruthy();
  expect(screen.getByText("笔记.md")).toBeTruthy();
  expect(screen.getByText("执行过程")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "允许一次" }));
  await vi.waitFor(() => expect(call).toHaveBeenCalled());
  expect(call).toHaveBeenCalledWith("agent.approve", {
    run: 3,
    approval: "call_1",
    allow: true,
  });
});

it("拒绝时提交 allow=false，取消可结束运行", async () => {
  render(
    <AgentPanel approvals={[approval]} activity={steps} run={(fn) => void fn()} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
  await vi.waitFor(() => expect(call).toHaveBeenCalled());
  expect(call).toHaveBeenCalledWith("agent.approve", {
    run: 3,
    approval: "call_1",
    allow: false,
  });

  fireEvent.click(screen.getByRole("button", { name: "取消执行" }));
  await vi.waitFor(() => expect(call).toHaveBeenCalledWith("agent.cancel", { run: 3 }));
});
