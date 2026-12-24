import { describe, expect, it } from "vitest";
import { fitRows, fullRow, groupMeasure, measureUnit, mainWidths } from "./pageLayout";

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
