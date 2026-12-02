// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApprovalSurface } from "../src/ApprovalSurface";
import { SurfaceHost } from "../src/SurfaceHost";
import type { Surface } from "../src/client";

afterEach(cleanup);

it("记忆候选提交修改并在终态保留原文", () => {
  const act = vi.fn(async () => {});
  const candidate: Surface = {
    ...pending,
    id: "memory_candidate:2",
    kind: "memory_candidate",
    payload: { category: "preference", rule: "周报简短", scope: null, reason: "请核实" },
    actions: [{ id: "edit", style: "primary" }],
  };
  const { rerender } = render(<SurfaceHost surface={candidate} act={act} busy={false} />);
  fireEvent.change(screen.getByLabelText("修改候选内容"), { target: { value: "周报三行" } });
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  expect(act).toHaveBeenCalledWith("edit", { value: "周报三行" });
  rerender(<SurfaceHost surface={{ ...candidate, phase: "settled", actions: [], outcome: "已保存：周报三行" }}
    act={act} busy={false} />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText("周报简短")).toBeTruthy();
  expect(screen.getByText("已保存：周报三行")).toBeTruthy();
});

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
  container: "inline",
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

it("执行进度视图只显示可核对的事实", () => {
  render(
    <SurfaceHost
      surface={{
        ...pending,
        id: "run:3",
        kind: "run",
        payload: {
          state: "执行中",
          calls: 2,
          budget: 12,
          step: "write_file",
          workdir: "C:/work",
        },
      }}
      act={vi.fn(async () => {})}
      busy={false}
    />,
  );
  expect(screen.getByText("执行中")).toBeTruthy();
  expect(screen.getByText("最近一步：write_file")).toBeTruthy();
  expect(screen.getByText(/2 \/ 12 次调用/)).toBeTruthy();
  expect(screen.getByText("C:/work")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
