// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AnnualTrendChart from "../src/design-system/charts/AnnualTrendChart";

const { chart } = vi.hoisted(() => ({chart: vi.fn()}));
vi.mock("../src/design-system/charts/ChartView", () => ({
  ChartView: (props: unknown) => { chart(props); return null; },
}));

beforeEach(() => vi.stubGlobal("ResizeObserver", class {
  observe() {}
  disconnect() {}
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); chart.mockClear(); });

it("年度折线把未报告的年份当成断点，读数和联动选择仍按真实年份", () => {
  const onYear = vi.fn();
  const points: [number, number | null][] = [[2000, 0], [2001, 3], [2004, 2], [2005, null], [2007, 8]];
  render(<AnnualTrendChart first={2000} last={2007} series={[
    {name: "全年", color: "#000", dash: false, points}, {name: "同轴对照", color: "#fff", dash: true, points: [[2004, 2], [2005, 3]]},
  ]} label="趋势" linkedYear={2004} onYear={onYear} />);
  const props = chart.mock.lastCall?.[0];
  expect(props.options.series[0].data).toEqual([
    [2000, 0], [2001, 3], [2002, null], [2004, 2], [2005, null], [2007, 8],
  ]);
  expect(props.options.series[1].data).toEqual([[2004, 2], [2005, 3]]);
  expect(props.options.series[0].connectNulls).toBe(false);
  expect(props.options.xAxis).toMatchObject({min: 2000, max: 2007});
  expect(screen.getByRole("group", {name: "趋势"}).getAttribute("data-selected-year")).toBe("2004");
  expect(props.options.series[0].symbol(null, {dataIndex: 0})).toBe("circle");
  expect(props.options.series[0].symbol(null, {dataIndex: 2})).toBe("none");
  expect(props.options.series[0].symbolSize(null, {dataIndex: 3})).toBe(6);
  props.onPointClick({value: [2002, null], seriesIndex: 0});
  expect(onYear).not.toHaveBeenCalled();
  props.onPointClick({value: [2004, 2], seriesIndex: 0});
  expect(onYear).toHaveBeenCalledWith(2004, 0);
  expect(points).toHaveLength(5);
});
