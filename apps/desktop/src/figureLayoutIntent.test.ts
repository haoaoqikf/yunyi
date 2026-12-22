import { describe, expect, it } from "vitest";
import { figureAndSource, possibleFigureLayout } from "./figureLayoutIntent";

describe("compose read-only layout actions", () => {
  it("recognizes a width edit and an explicit document side by side", () => {
    const titles = ["营收趋势", "毛利变化"];
    expect(figureAndSource("把营收趋势放大，再打开 https://example.com/report", titles))
      .toMatchObject({figure:"把营收趋势放大",open:{kind:"web",url:"https://example.com/report"}});
    expect(figureAndSource("把营收趋势放大并打开财报", titles)).toMatchObject({open:{kind:"source",recent:true}});
  });
  it("does not split instructions that generate data, navigate away or use an external browser", () => {
    const titles = ["营收趋势"];
    expect(figureAndSource("请分析营收趋势，然后打开网页",titles)).toBeUndefined();
    expect(figureAndSource("把营收趋势放大，再打开网页并下载原始数据",titles)).toBeUndefined();
    expect(figureAndSource("把营收趋势放大，再打开系统浏览器",titles)).toBeUndefined();
    expect(figureAndSource("把另一张销售图放大，再打开网页",titles)).toBeUndefined();
  });
});

it("routes a current chart or diagram to inline width, leaving named panel recovery separate", () => {
  expect(possibleFigureLayout("展开这张图。", ["营业额"])).toBe(true);
  expect(possibleFigureLayout("请帮我把这张图解展开", ["复盘流程"])).toBe(true);
  expect(possibleFigureLayout("把复盘流程放大", ["复盘流程"])).toBe(true);
  expect(possibleFigureLayout("把图放大", ["复盘流程"])).toBe(true);
  expect(possibleFigureLayout("展开这张图", [])).toBe(false);
  expect(possibleFigureLayout("展开「营业额」", ["营业额"])).toBe(false);
});
