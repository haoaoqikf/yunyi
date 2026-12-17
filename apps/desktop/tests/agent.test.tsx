// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CommandStatus } from "../src/CommandStatus";
import { ReplyStream } from "../src/StreamingReply";
afterEach(cleanup);

it("在输入状态区显示实际步骤，按确切编号停止，完成即移除入口", async () => {
  const onStop=vi.fn(async ()=>true), onTasks=vi.fn(), onBackground=vi.fn();
  const stream=new ReplyStream();
  const props={stream,onStop,onTasks,onBackground,online:true,question:7,sending:true,count:1,waiting:false};
  const {rerender} = render(<CommandStatus {...props} step="搜索网页"/>);
  expect(screen.getByRole("status").textContent).toBe("正在搜索网页");
  fireEvent.click(screen.getByRole("button",{name:"停止"}));
  expect(onStop).toHaveBeenCalledWith(7);
  expect(screen.getByRole<HTMLButtonElement>("button",{name:"停止"}).disabled).toBe(true);
  rerender(<CommandStatus {...props} question={undefined} count={0} sending={false} />);
  expect(screen.getByRole("status").textContent).toBe("");
  expect(screen.queryByRole("button",{name:"停止"})).toBeNull();
  rerender(<CommandStatus {...props} question={undefined} count={0} sending={false} background="task:demo" />);
  expect(await screen.findByText("已交给后台")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"查看进度"}));
  expect(onBackground).toHaveBeenCalledWith("task:demo");
});

it("并行有任务入口；到达网页预览阶段时只更新底部状态",()=>{
  const stream=new ReplyStream(), onTasks=vi.fn(), onStop=vi.fn(async()=>true), onBackground=vi.fn();
  render(<CommandStatus stream={stream} question={9} count={2} online sending={false} waiting={false} {...{onTasks,onStop,onBackground}} />);
  fireEvent.click(screen.getByRole("button",{name:"查看任务"}));
  expect(onTasks).toHaveBeenCalledOnce();
  act(()=>stream.receive({question:9,seq:1,body:"文字",components:[],stage:"preview_ready"}));
  expect(screen.getByRole("status").textContent).toBe("2 项正在处理");
});

it("网页阶段根据真实帧更新，不被滞后的工具步骤覆盖",()=>{
  const stream=new ReplyStream(), onTasks=vi.fn(), onStop=vi.fn(async()=>true), onBackground=vi.fn();
  const props={stream,onStop,onTasks,onBackground,online:true,question:9,sending:true,count:1,waiting:false};
  const {rerender}=render(<CommandStatus {...props} step="读取网页"/>);
  act(()=>stream.receive({question:9,seq:1,body:"",components:[],stage:"reading_web"}));
  expect(screen.getByRole("status").textContent).toBe("正在查网页");
  act(()=>stream.receive({question:9,seq:2,body:"",components:[],stage:"summarizing_web"}));
  expect(screen.getByRole("status").textContent).toBe("正在整理答案");
  rerender(<CommandStatus {...props} question={undefined} count={0} sending={false}/>);
  expect(screen.getByRole("status").textContent).toBe("");
});
