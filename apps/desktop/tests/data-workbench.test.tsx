// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "./render";
import { WorkbenchResults, type WorkbenchSnapshot } from "../src/DataWorkbench";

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
