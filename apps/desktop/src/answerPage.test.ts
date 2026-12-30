import type { AnswerPage } from "./contracts/conversation";
import type { ReplyComponent } from "./contracts/panel";
import {describe,expect,it} from "vitest";
import {arrangeAnswerRegions,documentSections} from "./answerPage";

const part = (title: string) => ({title, layout:{type:"text"}} as ReplyComponent);
const plan: AnswerPage = {source:"model", reason:"none",regions:[
  {kind:"flow",items:["t0"],source:"model"},
  {kind:"main",items:["v:甲","t1","t2"],source:"model",share:7,tall:true},
  {kind:"cards",items:["v:乙","v:丙"],source:"model"},
],blocks:{
  t0:{start:0,end:2,ready:true}, t1:{start:2,end:4,ready:true},t2:{start:4,end:6,ready:true},
  "v:甲":{index:0},"v:乙":{index:1},"v:丙":{index:2},
}};
describe("answer page identity and user placement",()=>{
  const parts = [part("甲"),part("乙"),part("丙")];
  it("keeps authored order, relative weights and spanning",()=>{
    expect(arrangeAnswerRegions(plan,parts)).toEqual(plan.regions);
  });
  it("reserves declared missing slots only while in flight",()=>{
    const partial = {...plan,blocks:{t0:plan.blocks.t0}};
    expect(arrangeAnswerRegions(partial,[],undefined,true)).toEqual(plan.regions);
    expect(arrangeAnswerRegions(partial,[]).flatMap(r=>r.items)).toEqual(["t0"]);
  });
  it("honors move, reading width and focus without mutating original plan",()=>{
    expect(arrangeAnswerRegions(plan,parts,{after:[{figure:"甲",anchor:"乙"}]}).flatMap(r=>r.items))
      .toEqual(["t0","t1","t2","v:乙","v:甲","v:丙"]);
    expect(arrangeAnswerRegions(plan,parts,{widths:{甲:"reading"}})[1])
      .toMatchObject({kind:"flow",items:["v:甲"],reading:true});
    expect(arrangeAnswerRegions(plan,parts,{focus:"丙"})[1]).toMatchObject({items:["v:丙"]});
    expect(plan.regions[1].items).toEqual(["v:甲","t1","t2"]);
  });
  it("resolves page heading anchors and keeps order when resizing the moved chart",()=>{
    const edits = {after:[{figure:"乙",anchor:"适用边界"}],widths:{乙:"reading" as const}};
    const result = arrangeAnswerRegions(plan,parts,edits,false,start=>start===2?"## 适用边界\n说明":"正文");
    expect(result.flatMap(r=>r.items)).toEqual(["t0","v:甲","t1","v:乙","t2","v:丙"]);
    expect(result.find(r=>r.items[0]==="v:乙")?.reading).toBe(true);
  });
  it("does not move ambiguous equal titles",()=>{
    expect(arrangeAnswerRegions(plan,[part("甲"),part("乙"),part("乙")],{focus:"乙"})).toEqual(plan.regions);
  });
});

describe("document chapter ownership",()=>{
  const body = "概览😀\n## 甲\n说明\n## 乙\n说明";
  const second = body.indexOf("## 乙");
  const page: AnswerPage = {document:true,source:"fallback",reason:"missing",blocks:{
    t0:{start:0,end:4,ready:true},t1:{start:4,end:second-1,ready:true},
    t2:{start:second-1,end:body.length-1,ready:true},"v:图":{index:0},
  },regions:[
    {kind:"flow",items:["t0"],source:"fallback"},
    {kind:"chapter",items:["t1","v:图"],source:"fallback"},
    {kind:"chapter",items:["t2"],source:"fallback"},
  ]};
  const section = {key:"figure",start:second,end:second,layout:"wide" as const,
    slots:[{key:"one",title:"图",block:0}]};
  it("keeps text-only peers beside evidence with Unicode ranges",()=>{
    const rows=documentSections(body,[section],page);
    expect(rows.map(row=>body.slice(row.chapter!.start,row.chapter!.end))).toEqual(["## 甲\n说明\n","## 乙\n说明"]);
    expect(rows[0].slots).toBe(section.slots);
  });
  it("keeps a same-scale comparison together with its full chapter",()=>{
    const pair={...section,layout:"compare" as const,slots:[...section.slots,{key:"two",title:"佐证",block:1}]};
    const rows=documentSections(body,[pair],page);
    expect(rows[0].chapter).toEqual({start:body.indexOf("## 甲"),end:second});
    expect(rows[0].slots).toBe(pair.slots);
  });
  it("never absorbs a manual placement or a second insertion point",()=>{
    const duplicate = {...section,key:"another",start:second-2,end:second-2};
    const moved = {...section,slots:[{...section.slots[0],moved:true}]};
    expect(documentSections(body,[moved],page)).toEqual([moved]);
    expect(documentSections(body,[duplicate,section],page)).toEqual([duplicate,section]);
  });
});
