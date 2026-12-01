// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AgentPanel } from "../src/AgentPanel";
import type { Activity } from "../src/client";

vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));

import { call } from "../src/client";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const steps: Activity[] = [
  { run: 3, question: 7, seq: 1, kind: "tool", title: "write_file", state: "执行中" },
];

it("展示执行过程并可以取消", async () => {
  render(<AgentPanel activity={steps} run={(fn) => void fn()} />);
  expect(screen.getByText("执行过程")).toBeTruthy();
  expect(screen.getByText("write_file")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "取消执行" }));
  await vi.waitFor(() => expect(call).toHaveBeenCalledWith("agent.cancel", { run: 3 }));
});

it("没有执行活动时不渲染", () => {
  const { container } = render(<AgentPanel activity={[]} run={(fn) => void fn()} />);
  expect(container.innerHTML).toBe("");
});
