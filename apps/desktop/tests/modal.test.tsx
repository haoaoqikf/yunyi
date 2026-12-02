// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { ModalHost } from "../src/ModalHost";
import { SurfaceSlot } from "../src/SurfaceHost";
import type { Surface } from "../src/client";

beforeAll(() => {
  // jsdom 没有实现对话框的显示方法，测试只需要语义：打开、关闭与 Esc。
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

afterEach(cleanup);

const secret: Surface = {
  id: "config:1",
  kind: "config",
  origin: "model",
  message: 7,
  container: "modal",
  payload: {
    item: "github_token",
    label: "GitHub 只读凭据",
    form_type: "secret",
    hint: "限定到该仓库的只读令牌",
  },
  state: "待确认",
  outcome: null,
  phase: "pending",
  revision: 1,
  actions: [
    { id: "submit", style: "primary" },
    { id: "cancel", style: "quiet" },
  ],
  created: "2026-12-01 10:00:00",
  decided: null,
};

it("弹窗独占呈现实例，初始焦点在关闭上", () => {
  render(
    <ModalHost
      surface={secret}
      act={vi.fn(async () => {})}
      busy={false}
      onClose={() => {}}
    />,
  );
  expect(screen.getByLabelText("GitHub 只读凭据")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "关闭" }));
});

it("Esc 只关闭，不产生决定", () => {
  const act = vi.fn(async () => {});
  const onClose = vi.fn();
  render(
    <ModalHost surface={secret} act={act} busy={false} onClose={onClose} />,
  );
  const dialog = screen.getByRole("dialog");
  const event = new Event("cancel", { bubbles: false, cancelable: true });
  fireEvent(dialog, event);
  expect(event.defaultPrevented).toBe(true);
  expect(onClose).toHaveBeenCalled();
  expect(act).not.toHaveBeenCalled();
});

it("关闭后原位保留待确认实例，可以从那里再次打开", () => {
  const onOpen = vi.fn();
  render(
    <SurfaceSlot
      surface={secret}
      act={vi.fn(async () => {})}
      busy={false}
      onOpen={onOpen}
    />,
  );
  expect(screen.getByText("这项配置需要单独填写。")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "打开确认" }));
  expect(onOpen).toHaveBeenCalled();
});

it("已结束的弹窗实例在原位显示结果而不是占位", () => {
  render(
    <SurfaceSlot
      surface={{ ...secret, state: "已完成", phase: "settled", actions: [], outcome: "已配置" }}
      act={vi.fn(async () => {})}
      busy={false}
      onOpen={() => {}}
    />,
  );
  expect(screen.getByText("已配置")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "打开确认" })).toBeNull();
});
