import { describe, it, expect } from "vitest";
import { preserveReplyBlocks, replyBlockKeys } from "./replyBlocks";
const chart = (title: string, amount=3) => ({title,layout:{type:"chart",amount}});
describe("逐块交付", () => {
  it("稳定复用未更新的组件，且实际数据变化不会被吞掉", () => {
    const first = [chart("营收"),chart("利润")];
    expect(preserveReplyBlocks(first,[chart("营收"),chart("利润")])).toBe(first);
    const next = preserveReplyBlocks(first,[chart("现金流"),chart("营收"),chart("利润",4)])!;
    expect(next[1]).toBe(first[0]);
    expect(next[2]).not.toBe(first[1]);
    expect(next[2].layout.amount).toBe(4);
  });
  it("晚到的前置图不占用原图的身份，同名图各自独立", () => {
    const first = [chart("利润"),chart("利润")];
    const next = [chart("营收"),...first];
    expect(new Set(replyBlockKeys(next)).size).toBe(3);
    expect(replyBlockKeys(next).slice(1)).toEqual(replyBlockKeys(first));
  });
});
