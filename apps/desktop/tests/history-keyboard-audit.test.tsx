// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import {WorkspaceHistory} from "../src/WorkspaceHistory";
import {call} from "../src/client";

vi.mock("../src/client", async original => ({...(await original<typeof import("../src/client")>()),call:vi.fn()}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const mock = vi.mocked(call);
const entry = {id: 12, kind: "analysis", title: "冰原工作", updated: "2026-12-19", turns: 2, match: "question", excerpt: "", filename: null, reply: 13};
const original = {id: 12, question: "原始提问摘要", question_preview: true, answer: "最新答案", created: "2026-12-19", resources: []};
const older = {id: 11, question: "更早的提问", answer: "", created: "2026-12-18", resources: []};
function setup(initialInspect=false) {
  mock.mockImplementation(async (method, params) => {
    if (method === "history.search") return {history: {items: [entry], before: null}};
    if (method === "history.inspect") return {historyDetail: params?.before ? {items:[older],before:null} : {items:[original],before:11}};
    if (method === "history.question_body") return {questionBody:{id:12,body:"完整的原始提问"}};
    throw Error(method);
  });
  render(<WorkspaceHistory initial="冰原" direct={false} presentation={initialInspect?"inspect":undefined}
    onJump={vi.fn()} onResume={vi.fn()} onResource={vi.fn()} onTranscript={vi.fn()}/>);
}
async function detail() {
  const control = await screen.findByRole("button",{name:"查看详情：冰原工作"});
  fireEvent.click(control);
  return screen.findByRole("button",{name:"查看完整提问"});
}
it("自然语言打开唯一详情后，返回聚焦该条搜索结果", async () => {
  setup(true);
  fireEvent.click(await screen.findByRole("button",{name:"返回列表"}));
  const control = await screen.findByRole("button",{name:"查看详情：冰原工作"});
  expect(document.activeElement).toBe(control);
});
it("从历史详情用键盘加载后，焦点移到第一条新增记录", async () => {
  setup();
  await detail();
  const more = screen.getByRole("button",{name:"加载更早的记录"});
  more.focus();
  fireEvent.click(more,{detail:0});
  const row = (await screen.findByText("更早的提问")).closest("li");
  expect(document.activeElement).toBe(row);
});
it("展开完整提问后，键盘焦点跟随到原文", async () => {
  setup();
  const expand = await detail();
  expand.focus();
  fireEvent.click(expand,{detail:0});
  const full = await screen.findByText("完整的原始提问");
  await waitFor(() => expect(document.activeElement).toBe(full));
});
