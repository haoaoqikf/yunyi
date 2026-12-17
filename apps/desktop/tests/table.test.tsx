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
      ["较低负数", "-9007199254740993"],
      ["负零", "-0.000"],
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
