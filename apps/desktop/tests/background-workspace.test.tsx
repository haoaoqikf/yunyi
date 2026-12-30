// @vitest-environment jsdom
import type { BackgroundTask } from "../src/contracts/background";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceBackground } from "../src/WorkspaceBackground";
import { render } from "./render";

const mocked = vi.hoisted(() => ({call:vi.fn()}));
vi.mock("../src/client", async importOriginal => ({
  ...(await importOriginal<typeof import("../src/client")>()), call:mocked.call,
}));
afterEach(() => { cleanup(); mocked.call.mockReset(); });

it("显示错过的计划与下次时间，不把错过当成任务运行", () => {
  const task: BackgroundTask = {
    id: "daily", name: "每日简报", source: null, due: "2026-12-16T01:00:00Z",
    state: "启用", revision: 1, blocked: false, last_missed: "2026-12-15T01:00:00Z",
    schedule: { kind: "daily", time: "09:00", zone: "Asia/Shanghai" }, delivery: "notification",
  };
  render(<WorkspaceBackground online tasks={[task]} canEdit onEdit={vi.fn()} onReply={vi.fn()}
    onReconnect={vi.fn()} onRefresh={async () => {}} />);
  const card = within(screen.getByRole("article", { name: "每日简报" }));
  expect(card.getByText(/最近错过：.+ · 超过补跑时限，未执行/)).toBeTruthy();
  expect(card.getByText(/下次：.+ · 上次：未运行/)).toBeTruthy();
  expect(card.getByRole("button", { name: "立即运行" })).toBeTruthy();
});

const scheduled: BackgroundTask = {
  id: "brief", name: "后台简报", source: null, due: null, state: "启用",
  delivery: "conversation", schedule: {kind:"interval",seconds:300}, revision:1, blocked:false,
};
const background = (tasks: BackgroundTask[]) => <WorkspaceBackground online tasks={tasks} canEdit
  onEdit={vi.fn()} onReply={vi.fn()} onReconnect={vi.fn()} onRefresh={async () => {}} />;

it("撤权后已停止或暂停的计划仍显示实际状态", () => {
  render(background([{...scheduled,blocked:true,state:"已停止"}, {...scheduled,id:"p",name:"已暂停的计划",blocked:true,state:"暂停"}]));
  const stopped = within(screen.getByRole("article",{name:scheduled.name}));
  const paused = within(screen.getByRole("article",{name:"已暂停的计划"}));
  expect(stopped.getByText(/^已停止 ·/)).toBeTruthy();
  expect(paused.getByText(/^暂停 ·/)).toBeTruthy();
  expect(stopped.queryByText(/等待授权/)).toBeNull();
  expect(paused.queryByText(/等待授权/)).toBeNull();
});

it("读取运行记录失败时可当场重试，长运行结果可展开原文", async () => {
  const full = "简报开头。".repeat(60) + "\n\n简报结论。";
  mocked.call.mockRejectedValueOnce(new Error("暂时超时"))
    .mockResolvedValue({...scheduled,runs:[{id:"run",state:"完成",started:"2026-12-18 09:00:00",
      finished:null,result:JSON.stringify({kind:"conversation",text:full})}],observations:[]});
  render(background([scheduled]));
  fireEvent.click(screen.getByRole("button",{name:"运行记录"}));
  const retry = await screen.findByRole("button",{name:"重试读取"});
  fireEvent.click(retry);
  const show = await screen.findByRole("button",{name:"查看完整运行结果"});
  expect(screen.queryByText(/简报结论/)).toBeNull();
  fireEvent.click(show);
  expect(screen.getByText(/简报结论/).textContent).toBe(full);
  expect(screen.queryByText(/简报开头。.*…$/)).toBeNull();
  expect(mocked.call).toHaveBeenNthCalledWith(2,"background.get",{id:"brief"});
});

it("运行状态、可读时间与失败原因分行；查看规则先于停止计划", async () => {
  const task = {...scheduled, source:12};
  const diagnostic = "测试：脚本没有返回可校验的 UTF-8 JSON 结果。";
  mocked.call.mockResolvedValue({...task,runs:[
    {id:"failed",state:"失败",started:"2026-12-19 09:00:00",finished:"2026-12-19 09:00:01",diagnostic},
    {id:"ok",state:"完成",started:"2026-12-18 09:00:00",finished:null},
  ],observations:[]});
  const onReply = vi.fn();
  render(<WorkspaceBackground online tasks={[task]} canEdit onEdit={vi.fn()} onReply={onReply}
    onReconnect={vi.fn()} onRefresh={async () => {}} />);
  fireEvent.click(screen.getByRole("button",{name:"运行记录"}));
  const list = await screen.findByRole("list",{name:"最近运行"});
  const [failed,completed]=within(list).getAllByRole("listitem");
  expect(within(failed).getByText("失败").getAttribute("data-state")).toBe("failed");
  expect(failed.querySelector("time")?.dateTime).toBe("2026-12-19T09:00:01.000Z");
  expect(within(failed).getByText(diagnostic).tagName).toBe("P");
  expect(within(completed).queryByText(diagnostic)).toBeNull();
  const rule=screen.getByRole("button",{name:"查看规则"});
  const stop=screen.getByRole("button",{name:"停止计划"});
  expect(rule.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(rule);
  expect(onReply).toHaveBeenCalledWith(12);
  expect(mocked.call.mock.calls).toEqual([["background.get",{id:"brief"}]]);
});

it("修复期间禁止重复运行，失败阶段和修复版本独立展示", async () => {
  const task={...scheduled,last_run:{id:"r",state:"失败",started:"2026-12-25 00:00:00",finished:null,
    stage:"validate",delivery_state:"not_delivered",diagnostic:"观察事件不接受 report。"},
    repair:{id:"fix",run:"r",state:"分析中",attempts:1}};
  mocked.call.mockResolvedValue({...task,runs:[task.last_run],observations:[],
    repairs:[{...task.repair,state:"已修复",applied_revision:2,diagnostic:"下次按原计划运行。"}]});
  render(background([task]));
  expect(screen.getByText("自动修复：分析中")).toBeTruthy();
  expect(screen.getByText(/校验 · 观察事件不接受 report/)).toBeTruthy();
  expect((screen.getByRole("button",{name:"立即运行"}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button",{name:"运行记录"}));
  const record=await screen.findByRole("list",{name:"最近运行"});
  expect(within(record).getByText("校验 · 未投递")).toBeTruthy();
  const repair=await screen.findByRole("list",{name:"修复记录"});
  expect(within(repair).getByText("已修复")).toBeTruthy();
  expect(within(repair).getByText(/版本 2/)).toBeTruthy();
});
