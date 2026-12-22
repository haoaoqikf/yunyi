import {describe,expect,it} from "vitest";
import { compositionPlacements } from "./compositionPlacement";

const cells = [
  {item:"净利润",col:1,span:8,row:1,rows:2},
  {item:"$reading",col:9,span:4,row:1,rows:1,treatment:"open"},
  {item:"现金流",col:9,span:4,row:2,rows:1},
  {item:"营收",col:1,span:6,row:3,rows:1},
];
const names=["营收","净利润","现金流"];
describe("authored composition",()=>{
  it("preserves exact coordinates, blank cells and logical order",()=>{
    expect(compositionPlacements(cells,names,true)?.map(p=>p.item)).toEqual(cells.map(p=>p.item));
    expect(compositionPlacements(cells,names,true)?.[0]).toMatchObject({col:1,span:8,row:1,rows:2});
  });
  it("rejects overlap, foreign and duplicate references, overflow and arbitrary CSS",()=>{
    expect(compositionPlacements([cells[0],{...cells[1],col:8},...cells.slice(2)],names,true)).toBeUndefined();
    for (const change of [{item:"其他"},{item:"现金流"},{span:Math.PI},{row:6,rows:2},{span:"1fr"},{treatment:"card"}]) {
      expect(compositionPlacements([...cells.slice(0,3),{...cells[3],...change}],names,true)).toBeUndefined();
    }
    expect(compositionPlacements(cells,names,false)).toBeUndefined();
  });
});
