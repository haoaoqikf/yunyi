// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "./render";
import { SortableTable, tableNumericColumns } from "../src/Table";

afterEach(cleanup);

describe("可排序宽表", () => {
  const columns = ["地区", "同比（%）", "描述", "状态", "档号", "来源"];
  const rows = [
    ["缺失", "—", "缺失不是 0", "", "01", "测试"],
    ["正值", "2.5%", "便于对照", "有效", "02", "测试"],
    ["零值", "0%", "真实零", "有效", "03", "测试"],
    ["负值", "-30％", "需要在记录详情读到的完整内容", "有效", "04", "原始资料"],
  ];

  it("遗漏值不参与数值排序且始终在末尾；同单位百分比按数值排序", () => {
    render(<SortableTable label="地区业务" columns={columns} rows={rows} />);
    const table = within(screen.getByRole("table", { name: "地区业务" }));
    const order = () => table.getAllByRole("row").slice(1).map(row => within(row).getAllByRole("cell")[0].textContent);
    fireEvent.click(table.getByRole("button", { name: "同比（%）" }));
    expect(order()).toEqual(["负值", "零值", "正值", "缺失"]);
    fireEvent.click(table.getByRole("button", { name: "同比（%）" }));
    expect(order()).toEqual(["正值", "零值", "负值", "缺失"]);
    expect(tableNumericColumns(["混合单位"], [["12"], ["3%"]])).toEqual([false]);
  });

  it("点击金额表头时精确比较大整数及高精度小数", () => {
    const amounts = [
      ["较高整数", "9,007,199,254,740,993"],
      ["较低整数", "9,007,199,254,740,992"],
      ["较高小数", "1.000000000000000002"],
      ["较低小数", "1.000000000000000001"],
      ["较高负数", "-9007199254740992"],
      ["较低负数", "−9007199254740993"],
      ["负零", "−0.000"],
      ["正零", "+00.00"],
      ["缺失", "—"],
    ];
    render(<SortableTable label="精确金额" columns={["条目", "金额（元）"]} rows={amounts} />);
    const table = within(screen.getByRole("table", { name: "精确金额" }));
    const header = table.getByRole("button", { name: "金额（元）" });
    const order = () => table.getAllByRole("row").slice(1).map(row => within(row).getAllByRole("cell")[0].textContent);
    fireEvent.click(header);
    expect(order()).toEqual(["较低负数", "较高负数", "负零", "正零", "较低小数", "较高小数", "较低整数", "较高整数", "缺失"]);
    fireEvent.click(header);
    expect(order()).toEqual(["较高整数", "较低整数", "较高小数", "较低小数", "负零", "正零", "较高负数", "较低负数", "缺失"]);
  });

  it("折叠记录预先展示关键数值，展开保留其余字段", () => {
    render(<SortableTable label="地区业务" columns={columns} rows={rows} />);
    const compact = within(screen.getByRole("region", { name: "地区业务" }));
    const trigger = compact.getByRole("button", { name: "展开记录：负值，同比（%）：-30％" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(compact.queryByText("原始资料")).toBeNull();
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(compact.getByText("原始资料")).toBeTruthy();
  });
});

it("混合科学计数法和普通十进制按精确数值排序，原文和缺失位置不变", () => {
  const rows = [
    ["缺失", "—"], ["极大乙", "9.007199254740993e+15"], ["较小", "1e-6"],
    ["负乙", "−.5"], ["零", "−0e+99999999999999999999"], ["最小正数", "2E−9"],
    ["极大甲", "9,007,199,254,740,992"], ["负甲", "-8e-1"], ["极微", "1e-99999999999999999999"],
  ];
  render(<SortableTable label="混合读数" columns={["标记", "读数（伏）"]} rows={rows} />);
  const table = within(screen.getByRole("table", {name: "混合读数"}));
  const toggle = table.getByRole("button", {name: "读数（伏）"});
  const cells = () => table.getAllByRole("row").slice(1).map(row =>
    within(row).getAllByRole("cell").map(cell => cell.textContent));
  fireEvent.click(toggle);
  expect(cells()).toEqual([rows[7], rows[3], rows[4], rows[8], rows[5], rows[2], rows[6], rows[1], rows[0]]);
  fireEvent.click(toggle);
  expect(cells()).toEqual([rows[1], rows[6], rows[2], rows[5], rows[8], rows[4], rows[3], rows[7], rows[0]]);
  expect(tableNumericColumns(["换算"], [["3%"], ["1e-6%"], ["—"]])).toEqual([true]);
  expect(tableNumericColumns(["混合量纲"], [["3%"], ["1e-6"]])).toEqual([false]);
});

it("更换表头时不会把旧列位置当成新列的排序", () => {
  const rows = [["甲", "20"], ["乙", "5"]];
  const { rerender } = render(<SortableTable label="表头更新" columns={["地区", "实绩"]} rows={rows} />);
  const body = () => within(screen.getByRole("table", {name: "表头更新"}));
  const first = () => within(body().getAllByRole("row")[1]).getAllByRole("cell")[0].textContent;
  fireEvent.click(body().getByRole("button", {name: "实绩"}));
  expect(first()).toBe("乙");
  rerender(<SortableTable label="表头更新" columns={["地区", "目标"]} rows={rows} />);
  expect(first()).toBe("甲");
  fireEvent.click(body().getByRole("button", {name: "目标"}));
  expect(first()).toBe("乙");
});
