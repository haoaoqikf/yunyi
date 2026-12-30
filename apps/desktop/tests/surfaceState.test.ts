import type { Surface } from "../src/contracts/conversation";
import { describe, expect, it } from "vitest";
import { mergeSnapshot, mergeSurface, retainHistorySurfaces } from "../src/surfaceState";

const base: Surface = {
  id: "s1",
  kind: "approval",
  origin: "client",
  message: 1,
  payload: {},
  state: "待确认",
  outcome: null,
  phase: "pending",
  revision: 2,
  actions: [],
  container: "inline",
  created: "2026-12-01 10:00:00",
  decided: null,
};

describe("实例的增量合并", () => {
  it("追加历史并刷新最新页时保留旧消息的卡片，且全局卡片不重复", () => {
    const older = { ...base, outcome: "已拒绝", phase: "settled" as const };
    const latest = { ...base, id: "latest", message: 2 };
    const global = { ...base, id: "global", message: null };
    const visible = retainHistorySurfaces([older, global], [latest, global], new Set([1]));
    expect(visible).toEqual([older, latest, global]);
    expect(retainHistorySurfaces(visible, [{ ...latest, revision: 3 }], new Set([1])))
      .toEqual([older, { ...latest, revision: 3 }]);
  });
  it("事件只更新已知实例", () => {
    const next = { ...base, revision: 3, state: "允许" };
    expect(mergeSurface([base], next)).toEqual([next]);
    expect(mergeSurface([], next)).toEqual([]);
  });

  it("旧版本事件被忽略", () => {
    const current = { ...base, revision: 5, state: "允许" };
    const stale = { ...base, revision: 4, state: "待确认" };
    expect(mergeSurface([current], stale)).toEqual([current]);
  });

  it("整页快照决定集合，同一实例取较高版本", () => {
    const older = { ...base, id: "s2", revision: 1 };
    const current = { ...base, revision: 7, state: "允许" };
    const page = [{ ...base, revision: 6, state: "待确认" }, older];
    expect(mergeSnapshot([current], page)).toEqual([
      { ...current, revision: 7 },
      older,
    ]);
  });

  it("快照里已有的实例不再回退到旧版本", () => {
    const current = { ...base, revision: 3 };
    expect(mergeSnapshot([current], [{ ...base, revision: 2 }])).toEqual([
      current,
    ]);
  });
});
