// @vitest-environment jsdom
import type { Surface } from "../src/contracts/conversation";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { render } from "./render";
import { afterEach, expect, it, vi } from "vitest";
import { ApprovalSurface } from "../src/ApprovalSurface";
import { SurfaceHost } from "../src/SurfaceHost";

afterEach(cleanup);

const pending: Surface = {
  id: "approval:3:call_1",
  kind: "approval",
  origin: "client",
  message: 7,
  payload: { tool_name: "write_file", target: "笔记.md" },
  state: "待确认",
  outcome: null,
  phase: "pending",
  revision: 1,
  actions: [
    { id: "allow", style: "primary" },
    { id: "deny", style: "quiet" },
  ],
  container: "inline",
  created: "2026-12-01 10:00:00",
  decided: null,
};

it("按核心返回的动作列表就地显示目标与按钮", () => {
  const act = vi.fn(async () => {});
  render(<ApprovalSurface surface={pending} act={act} busy={false} />);
  expect(screen.getByText("write_file")).toBeTruthy();
  expect(screen.getByText("笔记.md")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "允许一次" }));
  expect(act).toHaveBeenCalledWith("allow");
});

it("拒绝走同一个动作入口", () => {
  const act = vi.fn(async () => {});
  render(<ApprovalSurface surface={pending} act={act} busy={false} />);
  fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
  expect(act).toHaveBeenCalledWith("deny");
});

it("终态没有动作按钮但保留决定与结果", () => {
  render(
    <ApprovalSurface
      surface={{
        ...pending,
        state: "拒绝",
        phase: "settled",
        outcome: "已拒绝本次操作",
        actions: [],
      }}
      act={vi.fn(async () => {})}
      busy={false}
    />,
  );
  expect(screen.getByText("write_file")).toBeTruthy();
  expect(screen.getByText("已拒绝本次操作")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
});

it("动作列表为空时不显示按钮", () => {
  render(
    <ApprovalSurface
      surface={{ ...pending, state: "已中断", phase: "settled", actions: [] }}
      act={vi.fn(async () => {})}
      busy={false}
    />,
  );
  expect(screen.getByText("已中断")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
});

it("同一视图在消息内与独立挂载下表现一致", () => {
  const act = vi.fn(async () => {});
  const { unmount } = render(
    <article>
      <SurfaceHost surface={pending} act={act} busy={false} />
    </article>,
  );
  expect(screen.getByRole("button", { name: "允许一次" })).toBeTruthy();
  unmount();

  render(
    <div>
      <SurfaceHost surface={pending} act={act} busy={false} />
    </div>,
  );
  fireEvent.click(screen.getByRole("button", { name: "允许一次" }));
  expect(act).toHaveBeenCalledWith("allow");
});

it("旧消息槽不重复显示执行进度或停止入口", () => {
  render(
    <SurfaceHost
      surface={{
        ...pending,
        id: "run:3",
        kind: "run",
        payload: {
          state: "执行中",
          calls: 2,
          step: "write_file",
          workdir: "C:/work",
        },
      }}
      act={vi.fn(async () => {})}
      busy={false}
    />,
  );
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
});

it("文件卡不重复裸文件名，保留有意义的相对位置和交付定位", () => {
  const act = vi.fn(async () => {});
  const file: Surface = {...pending, id:"file:7", kind:"file", phase:"settled", state:"完成",
    payload:{name:"说明.txt", path:"说明.txt", size:12, state:"就绪"}, actions:[]};
  const view = render(<SurfaceHost surface={file} act={act} busy={false}/>);
  expect(screen.getAllByText("说明.txt", {exact:true})).toHaveLength(1);
  expect(screen.queryByRole("button", {name:"打开所在目录"})).toBeNull();
  view.rerender(<SurfaceHost surface={{...file, payload:{...file.payload, path:"资料/说明.txt"}}} act={act} busy={false}/>);
  expect(screen.getByText("资料/说明.txt")).toBeTruthy();
  view.rerender(<SurfaceHost surface={{...file, id:"delivered:7", payload:{...file.payload, path:"C:\\输出\\说明.txt"},
    actions:[{id:"reveal",style:"quiet"}]}} act={act} busy={false}/>);
  expect(screen.getByText("C:\\输出\\说明.txt")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"打开所在目录"}));
  expect(act).toHaveBeenCalledWith("reveal");
});

it("执行器审批明确标记请求来源，并解释未提供的目标", () => {
  render(<ApprovalSurface surface={{
    ...pending,
    payload: {
      tool_name: "写入文件",
      target: [],
      executor: "codex",
      executor_options: [{id: "deny", label: "拒绝"}],
    },
    actions: [{id: "executor_0", style: "quiet"}],
  }} act={vi.fn(async () => {})} busy={false} />);
  expect(screen.getByText("请求来源：Codex")).toBeTruthy();
  expect(screen.getByText("执行器未提供具体操作目标。")).toBeTruthy();
  expect(screen.getByRole("button", {name: "拒绝"})).toBeTruthy();
});
