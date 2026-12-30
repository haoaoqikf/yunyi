// @vitest-environment jsdom
import type { AcpStatus } from "../src/contracts/provider";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AcpButtons, useAcpStatus } from "../src/AcpTaskControls";
import { call } from "../src/client";

vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));

const invoke = vi.mocked(call);
const withState = (state: AcpStatus["agents"][number]["state"]): AcpStatus => ({
  default: "", agents: [{id: "codex", label: "Codex", version: "test", state}],
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function Task() {
  const controller = useAcpStatus(true);
  return <form><AcpButtons controller={controller} executor="codex" />
    <p role="status">{controller.pending ?? controller.notice}</p>
  </form>;
}

it("短暂连接失败可以在任务卡重新读取执行器状态", async () => {
  invoke.mockRejectedValueOnce(Error("核心暂不可用")).mockResolvedValueOnce(withState("available"));
  render(<Task />);
  const retry = await screen.findByRole("button", {name: "重新读取执行器状态"});
  fireEvent.click(retry);
  expect(await screen.findByRole("button", {name: "检查 Codex 连接"})).toBeTruthy();
  expect(invoke).toHaveBeenLastCalledWith("acp.status");
  expect(screen.queryByText("核心暂不可用")).toBeNull();
});

it("安装完成但握手失败时改为检查连接，并保留原错误", async () => {
  invoke.mockResolvedValueOnce(withState("missing"))
    .mockRejectedValueOnce(Error("首次握手失败"))
    .mockResolvedValueOnce(withState("available"));
  render(<Task />);
  fireEvent.click(await screen.findByRole("button", {name: "安装并连接 Codex"}));
  expect(await screen.findByRole("button", {name: "检查 Codex 连接"})).toBeTruthy();
  expect(screen.queryByRole("button", {name: "安装并连接 Codex"})).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("首次握手失败");
});

it("连接检查结束后在任务卡明确说明下一步登录", async () => {
  invoke.mockResolvedValueOnce(withState("available")).mockResolvedValueOnce(withState("login_required"));
  render(<Task />);
  fireEvent.click(await screen.findByRole("button", {name: "检查 Codex 连接"}));
  expect(await screen.findByRole("button", {name: "登录 Codex"})).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Codex：需要登录。");
});
