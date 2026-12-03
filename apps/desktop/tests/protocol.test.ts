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
});
