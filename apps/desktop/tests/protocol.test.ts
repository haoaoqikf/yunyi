import { describe, expect, it } from "vitest";
import fixtures from "@yunyi/protocol/fixtures";
import { validEnvelope } from "../src/client";

const retiredScene = { type: "linear_motion", title: "小车", initial_velocity: 0, acceleration: 2, duration: 4 };

describe("版本化共享协议", () => {
  it.each(fixtures.valid)("接收有效的 $kind 消息", (value) =>
    expect(validEnvelope(value)).toBe(true),
  );
  it.each(fixtures.invalid)("拒绝无效的 $kind 消息", (value) =>
    expect(validEnvelope(value)).toBe(false),
  );
  it("拒绝已退役的直线运动组件", () => {
    const envelope = { version: 1, kind: "event", name: "chat.stream", data: { question: 1, seq: 2, body: "原题", components: [retiredScene] } };
    expect(validEnvelope(envelope)).toBe(false);
  });
  it("接受与组件上限一致的多图计划", () => {
    const plan = ["营收", "毛利", "营业利润", "经营现金流", "收入结构", "承诺"];
    const envelope = { version: 1, kind: "response", id: "plan", result: { messages: [{ id: 1, body: "结论", detail: { visual_plan: plan } }] } };
    expect(validEnvelope(envelope)).toBe(true);
    expect(validEnvelope({ ...envelope, result: { messages: [{ id: 1, body: "结论", detail: { visual_plan: [...plan, "超出"] } }] } })).toBe(false);
  });
});
