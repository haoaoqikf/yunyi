import { describe, expect, it } from "vitest";
import { figureAndSource } from "./figureLayoutIntent";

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
