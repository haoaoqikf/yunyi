// @vitest-environment jsdom
import type { ChatMessage, ChatSendResult } from "../src/contracts/conversation";
import { historicalIntent } from "../src/WorkspaceHistory";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import App from "../src/App";
import { call } from "../src/client";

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
function setup(stall = false, pending?: { method: string; result: Promise<unknown> }) {
  let messages = [msg(1,"用户","原问题"),msg(2,"云仪","先前结论",1)];
  const discovery = {items:[{id:"seed",kind:"change",title:"新增资料",reason:"有新来源",draft:"查这条资料"}]};
  let release: (()=>void) | undefined;
  const mock = vi.mocked(call);
  mock.mockImplementation(async (method, args) => {
    if (method==="status") return {ready:true};
    if (method==="timeline") return {messages,items:[],memories:[],tasks:[],discovery};
    if (method === pending?.method) return pending.result;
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
  await screen.findByText("先前结论", {}, { timeout: 4000 });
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
  fireEvent.change(await screen.findByRole("textbox", {name:"消息"}), {target:{value:"查看连续对话"}});
  fireEvent.click(screen.getByRole("button", {name:"发送"}));
  await screen.findByRole("region",{name:"连续对话"});
  await act(async()=>release());
  expect(screen.queryByTestId("companion-instance")).toBeNull();
  expect(screen.getByRole("region",{name:"连续对话"})).toBeTruthy();
});

it.each([
  ["chat.send", "解释转换成本", false],
  ["workspace.open_content", "打开网页 " + url, false],
  ["chat.send", "解释转换成本", true],
  ["workspace.open_content", "打开网页 " + url, true],
] as const)("%s 失败只恢复未经编辑的草稿（%s，重新清空输入框 %s）", async (method, text, edited) => {
  let reject!: (error: Error) => void;
  const result = new Promise<never>((_, fail) => { reject = fail; });
  const { send, mock } = setup(false, { method, result });
  await screen.findByText("先前结论");
  const editor = screen.getByRole("textbox", { name: "消息" }) as HTMLTextAreaElement;
  send(text);
  expect(mock.mock.calls.some(([name]) => name === method)).toBe(true);
  expect(editor.value).toBe("");
  if (edited) {
    fireEvent.change(editor, { target: { value: "另一个想法" } });
    fireEvent.change(editor, { target: { value: "" } });
  }
  await act(async () => reject(new Error("请求未完成")));
  expect(await screen.findByText("请求未完成")).toBeTruthy();
  expect(editor.value).toBe(edited ? "" : text);
  fireEvent.change(editor, { target: { value: "" } });
});

it("打开网页期间切到连续对话，迟到的预览不会覆盖当前页面", async () => {
  let resolve!: (value: unknown) => void;
  const result = new Promise(done => { resolve = done; });
  const { send, mock } = setup(false, { method: "workspace.open_content", result });
  await screen.findByText("先前结论");
  send("打开网页 " + url);
  expect(mock.mock.calls.some(([name]) => name === "workspace.open_content")).toBe(true);
  send("查看连续对话");
  await screen.findByRole("region", { name: "连续对话" });
  await act(async () => resolve({ target: { kind: "web", url } }));
  expect(screen.getByRole("region", { name: "连续对话" })).toBeTruthy();
  expect(screen.queryByTestId("companion-instance")).toBeNull();
  expect(mock.mock.calls.some(([name]) => name === "chat.send")).toBe(false);
});

it("指明话题查原话无需开新模型任务，复合和开放式追问仍保留", () => {
  expect(historicalIntent("把之前关于青屿实验的原话翻出来看看")).toEqual({
    query:"青屿实验", direct:false, presentation:"inspect",
  });
  expect(historicalIntent("帮我把上次关于「年度图表」的原回答找出来")).toMatchObject({query:"年度图表"});
  expect(historicalIntent("把之前关于青屿实验的原话翻出来，再总结一下")).toBeUndefined();
  expect(historicalIntent("上次我们聊过哪些关于青屿实验的问题？")).toBeUndefined();
});

const compoundHistoryCommands = [
  "搜索历史里英伟达，然后总结我的观点",
  "找一下之前聊的英伟达，再跟微软对比",
  "回到刚才的报价表并导出 CSV",
];

it("单独的历史操作仍走本地，公开搜索和复合操作不被历史查询截获", () => {
  expect(historicalIntent("打开历史")).toEqual({query:"", direct:false});
  expect(historicalIntent("搜索历史里关于英伟达的记录")).toEqual({query:"关于英伟达", direct:false});
  expect(historicalIntent("回到刚才的报价表")).toEqual({query:"报价表", direct:true});
  expect(historicalIntent("找一下上次的「查资料并导出 CSV」的记录")).toBeDefined();
  for (const command of [...compoundHistoryCommands, "搜索英伟达最新财报"]) {
    expect(historicalIntent(command), command).toBeUndefined();
  }
});

it.each(compoundHistoryCommands)("把复合历史指令整句发给模型：%s", async command => {
  const {send,mock}=setup();
  await screen.findByText("先前结论");
  send(command);
  await waitFor(() => expect(mock).toHaveBeenCalledWith("chat.send", expect.objectContaining({text:command})));
  expect(mock.mock.calls.some(([method]) => method === "history.search")).toBe(false);
});

it("语义查历史从同一个输入到只读内容，返回到刚才的答案而不展示导航回执", async () => {
  const base = [msg(1, "用户", "原问题"), msg(2, "云仪", "先前结论", 1)];
  let messages = base;
  const request = "把我们以前聊过的青屿原话翻出来";
  const mock = vi.mocked(call);
  mock.mockImplementation(async (method, args) => {
    if (method === "status") return {ready:true};
    if (method === "timeline") return {messages,items:[],memories:[],tasks:[]};
    if (method === "chat.send") {
      messages = [...base, {...msg(3,"用户",request), detail:{navigation:"view"}},
        {...msg(4,"云仪","",3), detail:{workspace_view:"history"}}];
      return {id:3, workspace_view:"history",workspace_history_query:"青屿"};
    }
    if (method === "history.search") {
      expect(args).toMatchObject({query:"青屿"});
      return {history:{before:null,items:[{kind:"turn",id:1,title:"青屿",updated:"2026-12-15T00:00:00Z",turns:1,match:"question",excerpt:"原问题",filename:null,reply:2}]}};
    }
    if (method === "history.inspect") return {historyDetail:{before:null,
      items:[{id:1,question:"原问题",answer:"青屿原答复",created:"2026-12-15T00:00:00Z",resources:[]}]}};
    return {providers:[],default:null};
  });
  render(<TooltipProvider><App/></TooltipProvider>);
  const input = await screen.findByRole("textbox",{name:"消息"});
  const send=(text:string)=>{
    fireEvent.change(input,{target:{value:text}});
    fireEvent.click(screen.getByRole("button",{name:"发送"}));
  };
  await screen.findByText("先前结论");
  expect(screen.queryByRole("button",{name:"对话记录"})).toBeNull();
  expect(screen.queryByRole("button",{name:"工作现场"})).toBeNull();
  send(request);
  await screen.findByText("青屿原答复");
  send("回到刚才");
  await waitFor(()=>expect(screen.queryByRole("region",{name:"历史记录"})).toBeNull());
  expect(screen.getByText("先前结论")).toBeTruthy();
  expect(screen.queryByText(request)).toBeNull();
  send("打开发现");
  expect(await screen.findByText("暂无新发现")).toBeTruthy();
  expect(mock.mock.calls.filter(([method])=>method==="chat.send")).toHaveLength(1);
});

it("语义恢复唯一的旧项，只读恢复已登记执行而不重发任务", async () => {
  const request = "接着做上次的青屿分析";
  const question = msg(1,"用户","青屿分析");
  let messages = [question,msg(2,"云仪","原结果",1)];
  const mock = vi.mocked(call);
  mock.mockImplementation(async (method, args) => {
    if (method === "status") return {ready:true};
    if (method === "timeline") return {messages,items:[],memories:[],tasks:[]};
    if (method === "chat.send") {
      messages = [...messages, {...msg(3,"用户",request),detail:{navigation:"view"}}];
      return {id:3, workspace_view:"resume_history",workspace_history_query:"青屿"};
    }
    if (method === "history.search") return {history:{before:null,
      items:[{kind:"turn",id:1,title:"青屿分析",updated:"2026-12-15T00:00:00Z",turns:1,match:"question",excerpt:"",filename:null,reply:2}]}};
    if (method === "runs.inspect") {
      expect(args).toMatchObject({question:1});
      return {workScene:{root:1,title:"青屿分析",messages:[question,msg(2,"云仪","原结果",1)],progress:[],streams:[]}};
    }
    return {providers:[],default:null};
  });
  render(<TooltipProvider><App/></TooltipProvider>);
  await screen.findByText("原结果");
  fireEvent.change(screen.getByRole("textbox",{name:"消息"}),{target:{value:request}});
  fireEvent.click(screen.getByRole("button",{name:"发送"}));
  await screen.findByRole("heading",{name:"任务执行"});
  expect(mock.mock.calls.filter(([method])=>method==="chat.send")).toHaveLength(1);
});
