import {describe,expect,it} from "vitest";
import {composeSemanticLayout} from "./engine";
import {textMeasure,measureUnit} from "../../pageLayout";
import type {LayoutUnit} from "./types";
import type {SemanticRelation,AnswerPage} from "../../contracts/conversation";
import {semanticUnits} from "../semantic";

const unit=(id:string,measure=textMeasure("同级内容。".repeat(9)),role:LayoutUnit["unit"]["role"]="content",importance:LayoutUnit["unit"]["importance"]="secondary"):LayoutUnit=>({unit:{id,items:[id],role,importance},measure});
const relations:SemanticRelation[]=[{source:"chart",target:"analysis",type:"explanation"}];
describe("cross-device semantic layout",()=>{
 it("packs peers globally on desktop and keeps the same IDs/order on phone",()=>{
  const units=[unit("lead",textMeasure("核心结论"),"reading","primary"),...Array.from({length:7},(_,i)=>unit("peer"+i)),unit("chart",measureUnit("regular"),"content","primary"),unit("analysis",textMeasure("分析依据。".repeat(50)))];
  for(const width of [1920,1440,1024,768,390]){
   const tree=composeSemanticLayout({units,relations,width,gap:16});
   expect(tree.rows.flatMap(r=>r.ids)).toEqual(units.map(u=>u.unit.id));
   expect(tree.rows[0].ids).toEqual(["lead"]);
   for(const row of tree.rows)expect(row.spans.reduce((a,b)=>a+b,0)).toBe(12);
   if(width>=1024)expect(tree.rows.some(r=>r.ids.length>1)).toBe(true);
   if(width===390)expect(tree.rows.every(r=>r.ids.length===1)).toBe(true);
  }
 });
 it("rejects short notes next to a tall unit, allowing a readable full-row fallback",()=>{
  const units=[unit("short",textMeasure("一句结论")),unit("chart",measureUnit("regular"))];
  const tree=composeSemanticLayout({units,relations:[],width:1728,gap:16});
  expect(tree.rows.map(r=>r.ids)).toEqual([["short"],["chart"]]);
 });
 it("uses equal tracks for equal-weight equivalent peers",()=>{
  const units=[unit("a"),unit("b")];
  expect(composeSemanticLayout({units,relations:[],width:1440,gap:16}).rows[0].spans).toEqual([6,6]);
 });
 it("accepts two compact metric peers on a phone without scaling text",()=>{
  const small={min:130,ideal:160,max:200,height:90};
  expect(composeSemanticLayout({units:[unit("a",small),unit("b",small)],relations:[],width:390,gap:16}).rows[0].spans).toEqual([6,6]);
 });
 it("refuses incomplete or duplicated graph content rather than hiding source blocks",()=>{
  const page:AnswerPage={source:"model",reason:"none",regions:[],blocks:{t0:{start:0,end:10,ready:true}},semantic:{version:1,source:"legacy",units:[{id:"a",items:["t0~0"],importance:"secondary",role:"content"}],relations:[],readingOrder:["a"],fragments:{"t0~0":{start:0,end:9,ready:true}}}};
  expect(semanticUnits(page)).toBeUndefined();
  page.semantic!.fragments!["t0~0"].end=10;
  expect(semanticUnits(page)?.map(u=>u.id)).toEqual(["a"]);
 });
});
