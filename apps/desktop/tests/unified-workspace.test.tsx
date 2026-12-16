// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import App from "../src/App";
import { call, type ChatMessage, type ChatSendResult } from "../src/client";

vi.mock("@tauri-apps/api/core", () => ({isTauri:()=>false,invoke:vi.fn(async()=>null)}));
vi.mock("@tauri-apps/api/event", () => ({listen:vi.fn(async()=>()=>{})}));
vi.mock("../src/client", async original => ({...(await original<typeof import("../src/client")>()),call:vi.fn()}));
vi.mock("../src/WebPreview", () => ({WebPreview: ({url, visible, enabled}: {url:string;visible?:boolean;enabled?:boolean}) =>
  <div data-testid="companion-instance" data-visible={visible ?? enabled}>{url}<input aria-label="预览笔记"/></div>}));

afterEach(()=>{cleanup();vi.clearAllMocks();localStorage.clear();});

const url = "https://example.test/report";
const draft = "说明转换成本，旁边打开网页 https://example.test/report，一起对照。";
const hint = {id:3, workspace_companion:{target:{kind:"web",url},placement:"compare"}} satisfies ChatSendResult;
function msg(id:number,role:string,body:string,reply_to:number|null=null):ChatMessage {
  return {id,role,body,status:"完成",reply_to,item:null,created:"2026-12-15T00:00:00Z",detail:{}};
}
function setup(stall = false) {
  let messages = [msg(1,"用户","原问题"),msg(2,"云仪","先前结论",1)];
  const discovery = {items:[{id:"seed",kind:"change",title:"新增资料",reason:"有新来源",draft:"查这条资料"}]};
  let release: (()=>void) | undefined;
  const mock = vi.mocked(call);
  mock.mockImplementation(async (method, args) => {
    if (method==="status") return {ready:true};
    if (method==="timeline") return {messages,items:[],memories:[],tasks:[],discovery};
    if (method==="chat.send") {
      if (stall) await new Promise<void>(resolve=>{release=resolve;});
      messages=[...messages,msg(3,"用户",(args as {text:string}).text),msg(4,"云仪","主要结论已经就绪。",3)];
      return hint;
    }
    return {providers:[],default:null};
  });
  const {container}=render(<TooltipProvider><App/></TooltipProvider>);
  const send=(text:string)=>{
    fireEvent.change(screen.getByRole("textbox",{name:"消息"}),{target:{value:text}});
    fireEvent.click(screen.getByRole("button",{name:"发送"}));
  };
  return {container,send,mock,release:()=>release?.()};
}

it("一轮问答配对资料，切到后台或发现后返回同一预览", async () => {
  const {container,send,mock}=setup();
  await screen.findByText("先前结论");
  send(draft);
  await screen.findByText("主要结论已经就绪。");
  await waitFor(()=>expect(container.querySelector(".scene-grid")?.getAttribute("data-placement")).toBe("compare"));
  const companion=screen.getByTestId("companion-instance");
  expect(mock.mock.calls.filter(([method])=>method==="chat.send")).toHaveLength(1);
  expect(mock.mock.calls.some(([method])=>method==="workspace.open_content")).toBe(false);

  send("查看后台任务");
  await screen.findByRole("region",{name:"后台任务"});
  expect(container.querySelector(".scene-grid")?.getAttribute("data-preview")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"返回对话"}));
  expect(container.querySelector(".scene-grid")?.getAttribute("data-placement")).toBe("compare");
  expect(screen.getByTestId("companion-instance")).toBe(companion);

  fireEvent.click(screen.getByRole("button",{name:"发现 1"}));
  await screen.findByRole("region",{name:"发现列表"});
  fireEvent.click(screen.getByRole("button",{name:"返回"}));
  expect(screen.getByTestId("companion-instance")).toBe(companion);
  expect(container.querySelector(".scene-grid")?.getAttribute("data-placement")).toBe("compare");
});

it("用户已进入历史时忽略后来抵达的配对资料", async () => {
  const {send,mock,release}=setup(true);
  await screen.findByText("先前结论");
  send(draft);
  await waitFor(()=>expect(mock.mock.calls.some(([method])=>method==="chat.send")).toBe(true));
  fireEvent.click(screen.getByRole("button",{name:"对话记录"}));
  await screen.findByRole("region",{name:"连续对话"});
  await act(async()=>release());
  expect(screen.queryByTestId("companion-instance")).toBeNull();
  expect(screen.getByRole("region",{name:"连续对话"})).toBeTruthy();
});
