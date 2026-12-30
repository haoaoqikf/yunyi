import type { PanelNode, PanelStateDecl } from "../contracts/panel";
import {describe,it,expect} from "vitest";
import {filterChart,filterRows,validInput,sameInput,requiredComplete} from "./controls";
const state:PanelStateDecl[]=[
  {name:"query",kind:"text",label:"搜索",default:"",maxLength:3,required:true},
  {name:"companies",kind:"multi",label:"公司",default:[1,2],options:[{value:1,label:"甲"},{value:2,label:"乙"}]},
  {name:"dates",kind:"date",label:"日期",mode:"range",default:["2026-01-01","2026-03-01"]},
  {name:"years",kind:"range",label:"编号",min:1,max:3,default:[1,3],step:1}];
const chart:Extract<PanelNode,{type:"chart"}>={type:"chart",kind:"line",x:{label:"日期"},categories:["2026-01-01","2026-02-01","2026-03-01"],series:[
  {label:"甲",values:[1,2,3]},{label:"乙",values:[4,5,6]}],filters:[{bind:"companies",target:"series"},{bind:"dates",target:"category"}]};
const table:Extract<PanelNode,{type:"table"}>={type:"table",columns:["公司","日期","编号"],rows:[["甲","2026-01-01","1"],["甲","2026-02-01","2"],["乙","2026-02-01","2"]],filters:[{bind:"query",target:"column",column:0},{bind:"companies",target:"column",column:0},{bind:"dates",target:"column",column:1},{bind:"years",target:"column",column:2}]};
describe("native control state",()=>{
  it("rejects invalid types or bounds and accepts exact allowed values",()=>{
    expect(validInput(state[0],"测试")).toBe(true);
    expect(validInput(state[0],"四个文字")).toBe(false);
    expect(requiredComplete(state[0]," ")).toBe(false);
    expect(validInput(state[1],[1,1])).toBe(false);
    expect(validInput(state[1],[3])).toBe(false);
    expect(validInput(state[1],[2])).toBe(true);
    expect(validInput(state[2],["2026-02-30","2026-03-01"])).toBe(false);
    expect(validInput(state[2],["2026-02-01","2026-01-01"])).toBe(false);
    expect(validInput(state[3],[3,1])).toBe(false);
    expect(validInput(state[3],[2,3])).toBe(true);
    expect(sameInput([1,3],[1,3])).toBe(true);
  });
  it("filters chart and table without modifying source data or fabricating zero",()=>{
    const values={query:"甲",companies:[1],dates:["2026-02-01","2026-03-01"],years:[1,2]};
    const result=filterChart(chart,values,state)!;
    expect(result.series).toEqual([{label:"甲",values:[2,3]}]);
    expect(filterRows(table,values,state)).toEqual([["甲","2026-02-01","2"]]);
    expect(chart.series[1].values).toEqual([4,5,6]);
    expect(filterChart(chart,{...values,companies:[]},state)).toBeNull();
    expect(filterRows(table,{...values,query:"无"},state)).toEqual([]);
  });
});
