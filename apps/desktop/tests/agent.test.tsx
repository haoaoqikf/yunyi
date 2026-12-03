// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RunSurface } from "../src/RunSurface";
import { call, type Surface } from "../src/client";

vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const running: Surface = {
  id: "run:3", run: 3, message: 7, kind: "run", origin: "client",
  container: "inline", payload: { state: "执行中", step: "search_web" },
  phase: "pending", state: "待确认", outcome: null,
  actions: [{ id: "stop", style: "primary" }], revision: 1,
  created: "今天", decided: null,
};

it("按需读取过程，停止动作可在生成期间使用，完成后自动收起", async () => {
  vi.mocked(call).mockResolvedValue({ steps: [{ seq: 1, title: "search_web", state: "完成" }] });
  const act = vi.fn(async () => {});
  const { rerender } = render(<RunSurface surface={running} act={act} busy />);
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /查看过程/ }));
  expect((await screen.findByRole("listitem")).textContent).toContain("搜索网页");
  expect(call).toHaveBeenCalledWith("agent.steps", { run: 3 });
  fireEvent.click(screen.getByRole("button", { name: "停止" }));
  expect(act).toHaveBeenCalledWith("stop");

  rerender(<RunSurface
    surface={{ ...running, phase: "settled", actions: [], payload: { state: "完成" } }}
    act={act}
    busy={false}
  />);
  expect(screen.queryByRole("listitem")).toBeNull();
  expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /已完成 查看过程/ }));
  expect(await screen.findByRole("listitem")).toBeTruthy();
});
