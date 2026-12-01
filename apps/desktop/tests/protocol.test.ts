import { describe, expect, it } from "vitest";
import fixtures from "@yunyi/protocol/fixtures";
import { validEnvelope } from "../src/client";

describe("版本化共享协议", () => {
  it.each(fixtures.valid)("接收有效的 $kind 消息", (value) =>
    expect(validEnvelope(value)).toBe(true),
  );
  it.each(fixtures.invalid)("拒绝无效的 $kind 消息", (value) =>
    expect(validEnvelope(value)).toBe(false),
  );
});
