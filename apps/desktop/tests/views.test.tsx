// @vitest-environment jsdom
import schema from "@yunyi/protocol/schema";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SURFACE_VIEWS, SurfaceHost } from "../src/SurfaceHost";
import type { Surface } from "../src/client";

vi.mock("echarts/core", () => ({
  use: vi.fn(),
  init: () => ({ setOption: vi.fn(), on: vi.fn(), resize: vi.fn(), dispose: vi.fn() }),
}));
vi.mock("echarts/charts", () => ({ BarChart: {} }));
vi.mock("echarts/components", () => ({
  GridComponent: {},
  TooltipComponent: {},
}));
vi.mock("echarts/renderers", () => ({ CanvasRenderer: {} }));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  },
);

afterEach(cleanup);

function surface(kind: string, payload: Surface["payload"]): Surface {
  return {
    id: `${kind}:1`,
    kind,
    origin: "model",
    message: 7,
    container: "inline",
    payload,
    state: "待确认",
    outcome: null,
    phase: "pending",
    revision: 1,
    actions: [],
    created: "2026-12-01 10:00:00",
    decided: null,
  };
}

const noop = async () => {};

it("协议登记的类型都有对应视图", () => {
  const kinds = (schema as { definitions: { surfaceKind: { enum: string[] } } })
    .definitions.surfaceKind.enum;
  expect(Object.keys(SURFACE_VIEWS).sort()).toEqual([...kinds].sort());
});

it("任务总览显示名称、阶段与调用数", () => {
  render(
    <SurfaceHost
      surface={surface("tasks", {
        items: [
          { label: "项目代码重构", state: "执行中", calls: 6 },
          { label: "技术资料整理", state: "执行中", calls: 3 },
        ],
      })}
      act={noop}
      busy={false}
    />,
  );
  expect(screen.getByText("项目代码重构")).toBeTruthy();
  expect(screen.getByText("执行中 · 6 次调用")).toBeTruthy();
  expect(screen.getByText("技术资料整理")).toBeTruthy();
});

it("没有任务时说明当前为空", () => {
  render(
    <SurfaceHost surface={surface("tasks", { items: [] })} act={noop} busy={false} />,
  );
  expect(screen.getByText("当前没有进行中的任务。")).toBeTruthy();
});

it("表格实例可排序并标明截断", () => {
  render(
    <SurfaceHost
      surface={surface("table", {
        title: "关注的事项",
        columns: ["事项", "状态"],
        rows: [
          ["demo/repo#42", "等待评审"],
          ["demo/repo#7", "已合并"],
        ],
        truncated: true,
      })}
      act={noop}
      busy={false}
    />,
  );
  expect(screen.getByRole("table", { name: "关注的事项" })).toBeTruthy();
  expect(screen.getByText("demo/repo#42")).toBeTruthy();
  expect(screen.getByText("只显示前 20 行")).toBeTruthy();
});

it("图表实例与回答用同一份每日统计", async () => {
  render(
    <SurfaceHost
      surface={surface("chart", {
        title: "最近 7 天新增待处理 PR",
        type: "bar",
        days: [
          { date: "2026-12-01", covered: true, count: 2, items: [] },
          { date: "2026-12-02", covered: false, count: null, items: [] },
        ],
      })}
      act={noop}
      busy={false}
    />,
  );
  expect(await screen.findByText("每日新增事项", {}, { timeout: 3000 })).toBeTruthy();
  expect(screen.getByText("12-02 · 暂无数据")).toBeTruthy();
});

it("文件卡只显示元数据", () => {
  render(
    <SurfaceHost
      surface={surface("file", {
        name: "笔记.md",
        path: "笔记.md",
        size: 12,
        state: "就绪",
      })}
      act={noop}
      busy={false}
    />,
  );
  expect(screen.getAllByText("笔记.md").length).toBeGreaterThan(0);
  expect(screen.getByText("12 字节")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("全局授权卡展示 PowerShell 的范围及两个可信动作", () => {
  const act = vi.fn(async () => {});
  const card = surface("execution_trust", {
    mode: "grant",
    granted: {},
    capabilities: [{
      id: "terminal", label: "PowerShell", version: 1,
      description: "以当前 Windows 用户权限运行命令，可访问工作目录以外的资源。",
    }],
  });
  card.actions = [
    { id: "grant_all", style: "primary" },
    { id: "cancel_task", style: "quiet" },
  ];
  render(<SurfaceHost surface={card} act={act} busy={false} />);
  expect(screen.getByText(/当前 Windows 用户权限/)).toBeTruthy();
  expect(screen.getAllByRole("button")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "永久授权全部功能" }));
  fireEvent.click(screen.getByRole("button", { name: "取消任务" }));
  expect(act.mock.calls).toEqual([["grant_all"], ["cancel_task"]]);
});


it("决策卡将方案选择作为核心动作提交", () => {
  const act = vi.fn(async () => {});
  const card = surface("decision", {
    title: "采用哪种方案？",
    choices: ["小改", "重构"],
  });
  card.actions = [
    { id: "choose_0", style: "primary" },
    { id: "choose_1", style: "quiet" },
  ];
  render(<SurfaceHost surface={card} act={act} busy={false} />);
  expect(screen.getByText("采用哪种方案？")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "重构" }));
  expect(act).toHaveBeenCalledWith("choose_1");
});

it("交付文件卡只转发核心提供的定位动作", () => {
  const act = vi.fn(async () => {});
  const card = surface("file", {name: "book.pdf", path: "Downloads/book.pdf", size: 10});
  card.actions = [{id: "reveal", style: "primary"}];
  render(<SurfaceHost surface={card} act={act} busy={false} />);
  fireEvent.click(screen.getByRole("button", { name: "打开所在目录" }));
  expect(act).toHaveBeenCalledExactlyOnceWith("reveal");
});

it("高影响确认展示确切内容并只转发选择", () => {
  const act = vi.fn(async () => {});
  const card = surface("decision", {
    title: "发送邮件前确认", target: ["收件人：receiver@example.test", "附件：report.pdf"],
    preview: "要发送的正文", choices: ["确认发送", "取消"],
  });
  card.origin = "high-impact";
  card.actions = [{id: "choose_0", style: "primary"}, {id: "choose_1", style: "quiet"}];
  render(<SurfaceHost surface={card} act={act} busy={false} />);
  expect(screen.getByText("收件人：receiver@example.test")).toBeTruthy();
  expect(screen.getByText("要发送的正文")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(act).toHaveBeenCalledExactlyOnceWith("choose_1");
});
