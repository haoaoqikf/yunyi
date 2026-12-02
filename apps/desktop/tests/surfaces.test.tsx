// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApprovalSurface } from "../src/ApprovalSurface";
import { SurfaceHost } from "../src/SurfaceHost";
import type { Surface } from "../src/client";

afterEach(cleanup);

const pending: Surface = {
  id: "approval:3:call_1",
  kind: "approval",
  origin: "client",
  message: 7,
  payload: { tool_name: "write_file", target: "笔记.md" },
  state: "待确认",
  outcome: null,
  phase: "pending",
  revision: 1,
  actions: [
    { id: "allow", style: "primary" },
    { id: "deny", style: "quiet" },
  ],
  created: "2026-12-01 10:00:00",
  decided: null,
};

it("按核心返回的动作列表就地显示目标与按钮", () => {
  const act = vi.fn(async () => {});
  render(<ApprovalSurface surface={pending} act={act} busy={false} />);
  expect(screen.getByText("write_file")).toBeTruthy();
  expect(screen.getByText("笔记.md")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "允许一次" }));
  expect(act).toHaveBeenCalledWith("allow");
});

it("拒绝走同一个动作入口", () => {
  const act = vi.fn(async () => {});
  render(<ApprovalSurface surface={pending} act={act} busy={false} />);
  fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
  expect(act).toHaveBeenCalledWith("deny");
});

it("终态没有动作按钮但保留决定与结果", () => {
  render(
    <ApprovalSurface
      surface={{
        ...pending,
        state: "拒绝",
        phase: "settled",
        outcome: "已拒绝本次操作",
        actions: [],
      }}
      act={vi.fn(async () => {})}
      busy={false}
    />,
  );
  expect(screen.getByText("write_file")).toBeTruthy();
  expect(screen.getByText("已拒绝本次操作")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("动作列表为空时不显示按钮", () => {
  render(
    <ApprovalSurface
      surface={{ ...pending, state: "已中断", phase: "settled", actions: [] }}
      act={vi.fn(async () => {})}
      busy={false}
    />,
  );
  expect(screen.getByText("已中断")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("同一视图在消息内与独立挂载下表现一致", () => {
  const act = vi.fn(async () => {});
  const { unmount } = render(
    <article>
      <SurfaceHost surface={pending} act={act} busy={false} />
    </article>,
  );
  expect(screen.getByRole("button", { name: "允许一次" })).toBeTruthy();
  unmount();

  render(
    <div>
      <SurfaceHost surface={pending} act={act} busy={false} />
    </div>,
  );
  fireEvent.click(screen.getByRole("button", { name: "允许一次" }));
  expect(act).toHaveBeenCalledWith("allow");
});
