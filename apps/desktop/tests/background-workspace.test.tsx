// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceBackground } from "../src/WorkspaceBackground";
import { type BackgroundTask } from "../src/client";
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
