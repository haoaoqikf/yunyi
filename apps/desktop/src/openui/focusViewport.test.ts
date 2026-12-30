import type { ReplyComponent } from "../contracts/panel";
import { describe,expect,it } from "vitest";
import { focusEvidenceValue,focusViewportRoles } from "./focusViewport";

const chart = (values: Array<number | null>,unit="亿元") => ({
  type:"panel",title:"现金流",state:[],computed:[],layout:{type:"chart",kind:"line",x:{label:"年份"},
    y:{label:"金额",unit},categories:["2024","2025"],series:[{label:"现金流",values}]},
}) as ReplyComponent;

describe("focus viewport projection",()=>{
  it("keeps the verified final observation, including zero, and does not substitute older years",()=>{
    expect(focusEvidenceValue(chart([22,19]))).toEqual({category:"2025",value:"19 亿元"});
    expect(focusEvidenceValue(chart([22,0]))?.value).toBe("0 亿元");
    expect(focusEvidenceValue(chart([22,null]))).toBeUndefined();
    expect(focusEvidenceValue(chart([22,19],""))).toBeUndefined();
  });
  it("recognizes a standard focus skeleton and leaves custom coordinates untouched",()=>{
    const cells=[
      {item:"$reading",col:9,span:4,row:1,rows:1},
      {item:"净利润",col:1,span:8,row:1,rows:3},
      {item:"现金流",col:9,span:4,row:2,rows:1},
      {item:"营收",col:9,span:4,row:3,rows:1},
    ];
    const names=["净利润","现金流","营收"];
    expect([...focusViewportRoles(cells,names)!]).toEqual([["净利润","main"],["现金流","support"],["营收","later"]]);
    expect(focusViewportRoles(cells.map(item=>item.item==="营收"?{...item,col:1,row:4}:item),names)).toBeUndefined();
  });
});
