import type { Surface } from "../src/contracts/conversation";
import { expect, it } from "vitest";
import { requiresDecision } from "../src/surfaceState";

const surface = (overrides: Partial<Surface> = {}): Surface => ({
  id: "surface:1",
  kind: "approval",
  origin: "client",
  message: null,
  container: "inline",
  payload: {},
  state: "待确认",
  outcome: null,
  phase: "pending",
  revision: 1,
  actions: [{ id: "allow", style: "primary" }],
  created: "今天",
  decided: null,
  ...overrides,
});

it("只把真正需要用户决定的确认计入等待确认", () => {
  expect(requiresDecision(surface())).toBe(true);
  expect(requiresDecision(surface({ kind: "config", actions: [{ id: "submit", style: "primary" }] }))).toBe(true);
  expect(requiresDecision(surface({ kind: "execution_trust", payload: { mode: "grant" } }))).toBe(true);
  expect(requiresDecision(surface({ kind: "execution_trust", payload: { mode: "status" } }))).toBe(false);
});

it("文件交付卡和任务概览只是可操作卡片，不算等待确认", () => {
  const delivered = surface({
    kind: "file",
    origin: "file-delivery",
    payload: { name: "报告.html", path: "C:/tmp/报告.html", reveal: true },
    actions: [{ id: "reveal", style: "primary" }],
  });
  expect(requiresDecision(delivered)).toBe(false);
  expect(requiresDecision(surface({ kind: "tasks", actions: [] }))).toBe(false);
  expect(requiresDecision(surface({ kind: "run", actions: [{ id: "stop", style: "primary" }] }))).toBe(false);
});
