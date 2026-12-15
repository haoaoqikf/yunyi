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

it("只显示当前步骤和停止；完成后不留下旧步骤入口", async () => {
  const act = vi.fn(async () => {});
  const {rerender} = render(<RunSurface surface={running} act={act} busy={false} />);
  expect(screen.getByRole("status").textContent).toBe("搜索网页…");
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name:"停止", exact:true}));
  expect(act).toHaveBeenCalledWith("stop");

  rerender(<RunSurface
    surface={{...running, phase:"settled", actions:[], payload:{state:"完成"}}}
    act={act} busy={false} />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("button", {name:"停止"})).toBeNull();
  expect(screen.queryByRole("button", {name:"执行过程"})).toBeNull();
});
