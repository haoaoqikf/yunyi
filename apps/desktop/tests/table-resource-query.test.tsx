// @vitest-environment jsdom
import type { ResourceReference } from "../src/contracts/resource";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { call } from "../src/client";
import { TableResource } from "../src/TableResource";

vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()), call: vi.fn(),
}));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it.each(["sheet", "months"] as const)("原表 %s 变化期间及失败后不展示旧查询的数据", async change => {
  const ref: ResourceReference = {id: crypto.randomUUID(), version: 1, kind: "document", name: "两年.xlsx"};
  const first = {sheet: 0, sheets: ["旧年", "新年"], columns: ["数据"],
    rows: [["旧查询数值"]], truncated: true, filter_note: "旧月份范围"};
  const next = {...first, sheet: change === "sheet" ? 1 : 0, rows: [["新查询数值"]],
    filter_note: "新月份范围"};
  let reject!: (reason: Error) => void;
  vi.mocked(call).mockResolvedValueOnce(first)
    .mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }))
    .mockResolvedValueOnce(next);

  const ui = render(<TableResource resource={ref} months={2} />);
  await screen.findByText("旧查询数值");
  if (change === "sheet") fireEvent.change(screen.getByRole("combobox"), {target: {value: "1"}});
  else ui.rerender(<TableResource resource={ref} months={3} />);
  expect(screen.queryByText("旧查询数值")).toBeNull();
  expect(screen.queryByText("旧月份范围")).toBeNull();
  expect(screen.getByText("正在读取表格…")).toBeTruthy();

  await act(async () => reject(new Error("取数暂时失败")));
  expect(screen.getByText(/取数暂时失败/)).toBeTruthy();
  expect(screen.queryByText("旧查询数值")).toBeNull();
  expect(screen.queryByText("仍显示上次可用结果。")).toBeNull();
  expect(screen.getByRole("button", {name: "下载原表"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button", {name: "重试"}));
  await screen.findByText("新查询数值");
  expect(screen.getByText("新月份范围")).toBeTruthy();
  expect(vi.mocked(call)).toHaveBeenLastCalledWith("resource.preview_table", {
    id: ref.id, version: 1, sheet: next.sheet, months: change === "months" ? 3 : 2,
  });
});

it("只有表头时明确说明没有数据行", async () => {
  const ref: ResourceReference = {id: crypto.randomUUID(), version: 1, kind: "document", name: "空模板.csv"};
  vi.mocked(call).mockResolvedValue({sheet:0, sheets:["数据"], columns:["地区","金额"],
    rows:[], truncated:false, filter_note:""});
  render(<TableResource resource={ref} />);
  await screen.findByText("这张表只有列名，没有数据行。");
  expect(screen.getByRole("button", {name:"下载原表"})).toBeTruthy();
});
