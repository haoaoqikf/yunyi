// @vitest-environment jsdom
import type { DiscoveryItem } from "../src/contracts/conversation";
import { afterEach, expect, it } from "vitest";
import { matchingResearch, readResearchDraft, researchDraft, saveResearchDraft } from "../src/discoveryDraft";

const item: DiscoveryItem = {
  id: "change:" + "a".repeat(24), kind: "change", title: "资料", reason: "更新",
  draft: "核对变化。来源：https://example.org/source",
  source: {label:"来源", url:"https://example.org/source"},
};
afterEach(() => sessionStorage.clear());

it("草稿可修改并恢复，但清空或替换不能处理原发现", () => {
  const draft = researchDraft(item)!;
  const edited = item.draft + " 只列出两点。";
  expect(matchingResearch(draft, edited)).toEqual(draft);
  saveResearchDraft(sessionStorage, draft);
  expect(readResearchDraft(sessionStorage, edited)).toEqual(draft);
  expect(readResearchDraft(sessionStorage, "其他问题")).toBeNull();
  expect(matchingResearch(draft, "")).toBeNull();
  saveResearchDraft(sessionStorage, null);
  expect(readResearchDraft(sessionStorage, item.draft)).toBeNull();
  expect(researchDraft({...item,kind:"capability"})).toBeNull();
});
