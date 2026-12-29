import { describe, expect, it } from "vitest";
import { fitRows, fullRow, groupMeasure, measureUnit, mainWidths, balancedMainWidths, companionMeasure, measuredHeight, textMeasure } from "./pageLayout";
import {panelMeasure,tableGeometry} from "./contentMeasure";

const text = measureUnit("text");
const small = measureUnit("compact");
const regular = measureUnit("regular");
const columns = (items: typeof small[], width: number) => fitRows(items, width, 16).map(row => row.length);

describe("whole answer fitting", () => {
  it("packs as many readable peers as space permits and preserves a final partial row", () => {
    const items = Array(7).fill(text);
    expect(columns(items, 1440)).toEqual([3,3,1]);
    expect(columns(items, 900)).toEqual([2,2,2,1]);
    expect(columns(items, 410)).toEqual(Array(7).fill(1));
    expect(columns(items, 1800)).toEqual([4,3]);
  });
  it("budgets gaps, density, and the combined width of a complete chapter", () => {
    expect(columns([small,small], 831)).toEqual([1,1]);
    expect(columns([small,small], 832)).toEqual([2]);
    expect(columns([regular,regular], 832)).toEqual([1,1]);
    const pair = groupMeasure([small,small]);
    expect(fitRows([small,pair,regular], 1440, 16)).toEqual([[4,8],[12]]);
    expect(columns([small,small,fullRow,text,text], 1440)).toEqual([2,1,2]);
    expect(columns([regular,regular,regular], 1440)).toEqual([2,1]);
  });
  it("compares adjacent alternatives across rows without reordering", () => {
    const tall = measureUnit("text",800);
    expect(columns([text,tall,tall], 1000)).toEqual([1,2]);
    for (const width of [350,810,1024,1440,1900]) {
      const rows = fitRows([small,text,regular,fullRow,small], width, 16);
      expect(rows.flat()).toHaveLength(5);
      for (const row of rows) expect(row.reduce((a,b)=>a+b,0)).toBe(12);
    }
  });
});

describe("main composition intrinsic bounds",()=>{
  it("caps compact columns without stretching them into unreadable whitespace",()=>{
    expect(mainWidths([{...text,max:680},{min:300,ideal:500,max:570,height:400}],1440,16,7)).toEqual([680,570]);
    expect(mainWidths([{...text,max:680},{min:300,ideal:500,max:570,height:400}],1024,16,7)).toEqual([588,420]);
    expect(mainWidths([text,{min:300,ideal:500,max:570,height:400}],445,16,7)).toBeUndefined();
  });
  it("respects a dense or unbounded column and the minimum size of a tall stack",()=>{
    expect(mainWidths([regular,fullRow],1440,16,6)).toBeUndefined();
    expect(mainWidths([regular,text,small],1024,16,6,true)).toEqual([516,492]);
  });
});

describe("two-dimensional composition",()=>{
  const summary=textMeasure("样例结论：业务增长，数据口径不变。");
  const table=tableGeometry(["分类","解释","数值"],Array.from({length:8},(_,i)=>["样本 "+i,"这是一项需要读完整的说明",""+i]),true).measure;
  const longNote=textMeasure(Array.from({length:3},(_,i)=>"阶段 "+i+"\n"+"不同阶段的数据说明和变化原因需要结合图中的实际数值阅读。".repeat(5)).join("\n"));
  it("rejects a short introduction beside a tall table in both explicit and inferred rows",()=>{
    expect(mainWidths([summary,table],1440,16,6)).toBeDefined();
    expect(balancedMainWidths([summary,table],1440,16,6)).toBeUndefined();
    expect(fitRows([summary,table],1440,16)).toEqual([[12],[12]]);
  });
  it("measures attached narration with its chart at the actual cell width",()=>{
    const combined=companionMeasure(regular,longNote);
    expect(measuredHeight(combined,650)).toBeGreaterThan(regular.height);
    expect(measuredHeight(combined,1440)).toBeLessThan(measuredHeight(combined,650));
    expect(balancedMainWidths([summary,combined],1440,16,6)).toBeUndefined();
    expect(balancedMainWidths([regular,longNote],1440,16,7)).toBeDefined();
  });
  it("preserves equal peers and meaningful companion text, and stacks at small width",()=>{
    expect(balancedMainWidths([regular,regular],1440,16,6)).toEqual([712,712]);
    expect(balancedMainWidths([regular,longNote],445,16,7)).toBeUndefined();
    expect(fitRows([regular,regular,regular],1800,16,2).map(x=>x.length)).toEqual([2,1]);
  });
  it("keeps nested content height instead of counting just the tallest leaf",()=>{
    const nested=panelMeasure({type:"group",title:"样例",children:[{type:"table",columns:["A","B"],rows:Array.from({length:12},(_,i)=>["样本 "+i,"解释"])},{type:"text",text:"需要核对数据来源。".repeat(15)}]});
    expect(measuredHeight(nested,600)).toBeGreaterThan(400);
    expect(balancedMainWidths([summary,nested],1440,16)).toBeUndefined();
    const root=panelMeasure({type:"row",share:6,children:[
      {type:"text",text:"样例结论：数据口径不变。"},
      {type:"table",columns:["分类","数值"],rows:Array.from({length:12},(_,i)=>["样本 "+i,String(i)])},
    ]});
    expect(root.max).toBeLessThan(900);
  });
});
