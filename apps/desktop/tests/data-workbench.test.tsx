// @vitest-environment jsdom
import type { WorkbenchSnapshot } from "../src/contracts/workspace";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "./render";
import { WorkbenchResults } from "../src/DataWorkbench";

vi.mock("../src/design-system/charts/AnnualTrendChart", () => ({ default: () => null }));
afterEach(cleanup);

it("年度对照说明最高与最低只覆盖该年有值的国家", () => {
  const snapshot: WorkbenchSnapshot = {
    id: 880, version: 1, objective: "对比三个国家", metric: "gdp", countries: ["CHN", "JPN", "KOR"],
    start: 2021, end: 2022, phase: "complete", failures: [],
    series: { CHN: [[2021, 10], [2022, 12]], JPN: [[2021, 35], [2022, 36]], KOR: [[2021, 50]] },
  };
  render(<WorkbenchResults snapshot={snapshot} update={vi.fn()} rawVisible onInspectRows={vi.fn()} />);
  expect(screen.getByText("有数据国家的最高与最低相差")).toBeTruthy();
  expect(screen.getByText("韩国暂无 2022 年数据。")).toBeTruthy();
  expect(screen.queryByText("最高与最低相差", { exact: true })).toBeNull();

  fireEvent.change(screen.getByRole("combobox", { name: "读取年份" }), { target: { value: "2021" } });
  expect(screen.getByText("最高与最低相差", { exact: true })).toBeTruthy();
  expect(screen.getByText("韩国与中国 · 2021 年")).toBeTruthy();
  expect(screen.queryByText("韩国暂无 2022 年数据。")).toBeNull();
  expect(within(screen.getByRole("table", { name: "原始数据" })).getByRole("button", { name: "读取 2021 年" })
    .getAttribute("aria-pressed")).toBe("true");
});

it("实际年度比较保留来源小数，切年后正确区分非零差、真零和缺项", () => {
  const snapshot: WorkbenchSnapshot = {
    id: 882, version: 1, objective: "两年对比", metric: "gdp", countries: ["CHN", "JPN", "KOR"],
    start: 2021, end: 2022, phase: "complete", failures: [],
    series: { CHN: [[2021, 200.5], [2022, 100.25]], JPN: [[2021, 200.5], [2022, 100.49]] },
  };
  render(<WorkbenchResults snapshot={snapshot} update={vi.fn()} rawVisible onInspectRows={vi.fn()} />);
  const readout = () => screen.getByLabelText("2022 年读数");
  const gap = () => document.querySelector(".bench-total")?.textContent;
  const table = within(screen.getByRole("table", {name: "原始数据"}));

  expect(gap()).toBe("0.24 美元");
  expect(within(readout()).getByText("100.25")).toBeTruthy();
  expect(within(readout()).getByText("100.49")).toBeTruthy();
  expect(table.getByText("100.49")).toBeTruthy();
  expect(screen.getByText("有数据国家的最高与最低相差")).toBeTruthy();
  expect(screen.getByText("韩国暂无 2022 年数据。")).toBeTruthy();

  fireEvent.click(table.getByRole("button", {name: "读取 2021 年"}));
  expect(gap()).toBe("0 美元");
  expect(within(screen.getByLabelText("2021 年读数")).getAllByText("200.5")).toHaveLength(2);
  expect(screen.getByText("韩国暂无 2021 年数据。")).toBeTruthy();
  expect(table.getByRole("button", {name: "读取 2021 年"}).getAttribute("aria-pressed")).toBe("true");

  fireEvent.change(screen.getByRole("combobox", {name: "读取年份"}), {target: {value: "2022"}});
  expect(gap()).toBe("0.24 美元");
});
