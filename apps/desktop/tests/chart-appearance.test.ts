import { expect, it } from "vitest";
import { barOptions } from "../src/design-system/charts/barOptions";
import { chartColorPicker, chartHeatPalette, readableChartColor } from "../src/design-system/charts/chartAppearance";
import { inkOnChartFill, type ChartColors } from "../src/design-system/charts/theme";

const shade = (strong: string) => ({strong, satin:strong, quiet:strong});
const byName = {blue:shade("#2255bb"), orange:shade("#bb5522"), teal:shade("#128372"), purple:shade("#604ab8")};
const colors: ChartColors = {
  bars:byName, line:"#2255bb", readingLine:"#366e9f", caption:"#4c5362", canvas:"#ffffff", grid:"#bebebe", surface:"#ffffff",
  ink:"#000000", fontFamily:"sans-serif", fontSize:13, lineHeight:20, forcedColors:false,
  named:{green:"#218452",red:"#a73b52",yellow:"#956d13",pink:"#a65382",neutral:"#657180"},
  continuous:["#e7ecf3","#2255bb"], diverging:["#a73b52","#e7ecf3","#128372"],
  change:{gain:"#128372",loss:"#bb5522"},
  series:Object.values(byName).map(entry=>entry.strong), circular:[], mixedBar:[], treeSwatches:[], stageOutline:"#000000", stages:[],
};

it("resolves explicit series names independently of ordering and adjusts a low contrast hex", () => {
  const color = chartColorPicker({palette:"cool", colors:{"微软":"blue","谷歌":"teal"}},colors,colors.series);
  expect(color(0,"微软")).toEqual(byName.blue.strong);
  expect(color(1,"微软")).toEqual(byName.blue.strong);
  expect(color(0,"谷歌")).toEqual(byName.teal.strong);
  expect(color(2,"谷歌")).toEqual(byName.teal.strong);
  expect(readableChartColor("#ffffff",colors)).not.toEqual("#ffffff");
  expect(readableChartColor("#ffffff",{...colors, forcedColors:true})).toEqual(colors.ink);
  expect(inkOnChartFill("#002244")).toEqual("#fff");
});

it("colors a named category independently of order and preserves missing and zero values", () => {
  const run = (categories: string[], values: (number|null)[]) => barOptions({
    categories, series:[{label:"利润",values}], legend:true,
    appearance:{colorBy:"category",colors:{"Q2":"teal"},highlight:"Q2",labels:"focus",legend:false,grid:false,fill:"solid"},
  },colors) as {
    yAxis: { splitLine:{show:boolean} }; legend: {show:boolean};
    series: {data:({value:number; itemStyle:{color:string; borderWidth?:number}}|null)[];
      markLine:{data:unknown[]}; markPoint:{data:{value:string}[]} }[];
  };
  const original = run(["Q1","Q2","Q3"],[null,0,20]);
  const reordered = run(["Q2","Q3","Q1"],[0,20,null]);
  expect(original.legend.show).toBe(false);
  expect(original.yAxis.splitLine.show).toBe(false);
  expect(original.series[0]?.markLine.data).toContainEqual({yAxis:0});
  expect(original.series[0]?.data[0]).toBeNull();
  expect(original.series[0]?.markPoint.data.map(mark=>mark.value)).toEqual(["—","0"]);
  const point = original.series[0]?.data[1];
  expect(point).toMatchObject({value:0,itemStyle:{color:byName.teal.strong,borderWidth:2}});
  expect(reordered.series[0]?.data[0]).toEqual(point);
  expect(reordered.series[0]?.data[2]).toBeNull();
});

it("uses theme-specific named data colors and still checks their plot contrast", () => {
  expect(readableChartColor("pink", colors)).toBe(colors.named.pink);
  const dark = {...colors, surface:"#181b24", named:{...colors.named,pink:"rgb(239, 161, 205)"}};
  expect(readableChartColor("pink", dark)).toBe(dark.named.pink);
  expect(readableChartColor("pink", {...dark, forcedColors:true})).toBe(dark.ink);
  expect(readableChartColor("gray", colors)).toBe(colors.named.neutral);
});

it("separates magnitude and deviation scales, and keeps both ends with a uniform content color", () => {
  expect(chartHeatPalette(undefined, colors)).toEqual(colors.continuous);
  const appearance = {colorScale:"diverging",color:"blue",colorBy:"uniform"} as const;
  expect(chartHeatPalette(appearance, colors)).toEqual([colors.diverging[0], colors.diverging[1], byName.blue.strong]);
  expect(chartHeatPalette(appearance, {...colors, forcedColors:true})).toEqual(colors.diverging);
});

it("binds a short annotation to an observed bar without inserting data or labeling a missing bar",()=>{
  const spec = {categories:["甲","乙","丙"], series:[{label:"结果",values:[10,null,-2]}], legend:false};
  const options = (category: string)=>barOptions({...spec,annotation:{series:"结果",category,text:"这一项发生变化"}},colors) as {
    series: {data: ({value:number}|null)[]; markPoint:{data:{coord?:[string,number];symbolSize?:number}[]}}[];
  };
  const annotated = options("丙");
  expect(annotated.series[0].data.map((point: {value:number}|null)=>point?.value ?? null)).toEqual([10,null,-2]);
  expect(annotated.series[0].markPoint.data).toContainEqual(expect.objectContaining({
    coord:["丙",-2],label:expect.objectContaining({position:"bottom"}),
  }));
  expect(options("乙").series[0].markPoint.data.every((point: {symbolSize?:number})=>point.symbolSize===undefined)).toBe(true);
});


it("短类别在并排绘图区按真实字宽避让，长文本仍然有截断边界", () => {
  const axis = (categories:string[]) => (barOptions({
    categories, series:[{label:"观测",values:categories.map((_,i)=>i)}], legend:false,
  },colors) as {xAxis:{axisLabel:{width?:number;interval?:number;hideOverlap:boolean}}}).xAxis.axisLabel;
  const ticks = axis(["阶段一","阶段二","阶段三","阶段四","阶段五","阶段六"]);
  expect(ticks).toMatchObject({interval:0,hideOverlap:true});
  expect(ticks.width).toBeUndefined();
  expect(axis(["这段内容无法在一根柱的宽度内完整展示"]).width).toBeGreaterThan(0);
});
