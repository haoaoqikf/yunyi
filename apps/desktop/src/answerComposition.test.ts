import { describe, it, expect } from "vitest";
import { composeAnswer } from "./answerComposition";
import type { ReplyComponent } from "./client";
const chart = (title:string, after?:number): ReplyComponent => ({
  type:"panel",title,after,state:[],computed:[],layout:{type:"chart",kind:"bar",x:{label:"季度"},categories:["Q1","Q2"],
    series:[{label:title,values:[9,12]}]},
});
const base = {pending:false,unfinished:false};
describe("unified answer document", ()=>{
  it("has no synthetic card for a simple answer",()=>{
    const out=composeAnswer({...base,body:"环比就是和上一期比较。",parts:[]});
    expect(out.sections).toEqual([]);
    expect(out.wideRail).toBe(false);
  });
  it("joins a short model explanation and its single chart at a Unicode-safe position",()=>{
    const out=composeAnswer({...base,body:"📈 二季度增长。\n\n这是图后说明。",parts:[chart("订单",10)]});
    expect(out.sections[0]).toMatchObject({key:"position:11",start:11,companion:true,slots:[{key:"block:0",block:0,title:"订单"}]});
  });
  it("uses the same section structure for a pending plan and a singleton semantic anchor",()=>{
    const body='营收已核验。\n<!-- yunyi-figures: {"figures":["营收","利润"],"layout":"compare"} -->';
    const pending=composeAnswer({body,parts:[chart("营收")],pending:true,unfinished:true});
    const done=composeAnswer({...base,body,parts:[chart("营收"),chart("利润")]});
    expect(pending.sections[0].slots.map(s=>s.block)).toEqual([0,undefined]);
    expect(done.sections[0].slots[0].key).toBe(pending.sections[0].slots[0].key);
    expect(done.sections[0].slots.map(s=>s.title)).toEqual(["营收","利润"]);
  });
  it("uses inferred sections for a lone explicitly named chart and retains unattached resources at their trusted positions",()=>{
    const body="一句结论。\n\n## 订单\n二季度上升。";
    const out=composeAnswer({...base,body,parts:[chart("订单")]});
    expect(out.sections[0].slots[0].title).toBe("订单");
    expect(out.sections[0].key).toMatch(/^anchor/);
    expect(out.wideRail).toBe(false);
  });
  it("keeps every unambiguous chart with its section, including the fourth", () => {
    const titles = ["来电量", "解决率", "工单时长", "回访人数"];
    const body = "## 客服指标\n来电量、解决率、工单时长和回访人数。\n\n## 下周安排\n安排值班。";
    const out = composeAnswer({...base, body, parts:titles.map(title => chart(title))});
    expect(out.sections).toHaveLength(1);
    expect(out.sections[0].start).toBe(body.indexOf("## 下周安排"));
    expect(out.sections[0].slots.map(slot => slot.title)).toEqual(titles);
  });
  it("ranks an exact heading above a heading that merely contains the chart name", () => {
    const body = "## 云营收\n云业务单列。\n\n## 营收\n总营收口径。\n\n## 下周安排\n整理数据。";
    const out = composeAnswer({...base, body, parts:[chart("营收")]});
    expect(out.sections[0]).toMatchObject({start:body.indexOf("## 下周安排"), layout:"reading"});
  });
  it("does not widen three reading charts, but respects an explicit gallery",()=>{
    const names=["营收","净利润","经营现金流"];
    const body="<!-- yunyi-report -->\n\n" + names.map(title=>
      `## ${title}\n内容。\n<!-- yunyi-figures: {"figures":["${title}"],"layout":"reading"} -->`
    ).join("\n\n");
    const normal=composeAnswer({...base,body,parts:names.map(name=>chart(name))});
    expect(normal.wideRail).toBe(false);
    expect(normal.sections.map(s=>s.layout)).toEqual(["reading","reading","reading"]);
    const planned=composeAnswer({...base,body:"准备结果。",parts:names.map(name=>chart(name)),plan:names});
    expect(planned.sections[0]).toMatchObject({planned:true,gallery:false,layout:"reading"});
    const requested=composeAnswer({...base,body:"按要求展开图表。",parts:names.map(name=>chart(name)),plan:names,gallery:true});
    expect(requested.sections[0]).toMatchObject({planned:true,gallery:true});
  });
  it("keeps a linked business surface in the document without phantom duplicate plan slots",()=>{
    const out=composeAnswer({...base,body:"数据已取得。",parts:[chart("已绑定"),chart("其他")],
      linked:new Set([0]),plan:["已绑定","其他"]});
    expect(out.sections.filter(x=>x.linked)).toHaveLength(1);
    expect(out.sections.flatMap(x=>x.slots.map(y=>y.title))).toEqual(["其他"]);
  });
});
