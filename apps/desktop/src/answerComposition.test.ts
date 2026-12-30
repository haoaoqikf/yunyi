import type { ReplyComponent } from "./contracts/panel";
import { describe, it, expect } from "vitest";
import { figureCompanionMode, denseFlowCompanionLanes, comparisonChanges, isComparisonPlan, composeAnswer, sharedBarLegend } from "./answerComposition";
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
    expect(out.wideRail).toBe(true);
  });
  it("keeps every unambiguous chart with its section, including the fourth", () => {
    const titles = ["来电量", "解决率", "工单时长", "回访人数"];
    const body = "## 客服指标\n来电量、解决率、工单时长和回访人数。\n\n## 下周安排\n安排值班。";
    const out = composeAnswer({...base, body, parts:titles.map(title => chart(title))});
    expect(out.sections).toHaveLength(1);
    expect(out.sections[0].start).toBe(body.indexOf("## 下周安排"));
    expect(out.sections[0].slots.map(slot => slot.title)).toEqual(titles);
    expect(out.sections[0].adaptive).toBe("grid");
  });
  it("ranks an exact heading above a heading that merely contains the chart name", () => {
    const body = "## 云营收\n云业务单列。\n\n## 营收\n总营收口径。\n\n## 下周安排\n整理数据。";
    const out = composeAnswer({...base, body, parts:[chart("营收")]});
    expect(out.sections[0]).toMatchObject({start:body.indexOf("## 下周安排"), layout:"lead"});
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

describe("adaptive result width", () => {
  const body = "前三季度经营摘要。";
  const plan = ["营业收入","归母净利润","毛利率","销量与海外销量"];
  const parts = plan.map(title=>chart(title,body.length));
  const input = {...base, body, plan, parts};
  it("widens completed peers locally without changing their identity or promoting a primary", () => {
    const output = composeAnswer(input);
    expect(output.wideRail).toBe(false);
    expect(output.sections).toHaveLength(1);
    expect(output.sections[0]).toMatchObject({adaptive:"grid",gallery:false});
    expect(output.sections[0].slots.map(slot=>slot.title)).toEqual(plan);
    for (const count of [2,3,4]) {
      expect(composeAnswer({...base,body,parts:parts.slice(0,count)}).sections[0].adaptive).toBe("grid");
    }
  });
  it("keeps explicit order, edited positions, pending or missing figures and resource surfaces intact", () => {
    for (const override of [
      {pending:true}, {unfinished:true}, {parts:parts.slice(1)}, {gallery:true}, {resourceFocus:true},
      {linked:new Set([1])}, {edits:{widths:{营业收入:"reading" as const}}},
      {edits:{after:[{figure:plan[2],anchor:plan[0]}]}},
      {body:'<!-- yunyi-figures: {"figures":["营业收入","归母净利润"],"relation":"sequence"} -->'},
    ]) expect(composeAnswer({...input,...override}).sections.every(s=>!s.adaptive)).toBe(true);
  });
  it("separates prose positions and gives dense results a full row", () => {
    const separate = composeAnswer({...base,body,parts:[chart("营收",2),chart("利润",body.length)]});
    expect(separate.sections.map(s=>s.adaptive)).toEqual(["single","single"]);
    const table: ReplyComponent = {...chart("明细"),layout:{type:"table",columns:["季度","甲","乙","丙","丁"],rows:[["2024","10","20","30","40"]]}};
    expect(composeAnswer({...base,body,parts:[table]}).sections[0].adaptive).toBe("single");
    const wideTable: ReplyComponent = {...table,layout:{type:"table",columns:Array.from({length:12},(_,i)=>"长指标"+i),rows:[]}};
    expect(composeAnswer({...base,body,parts:[wideTable]}).sections[0].adaptive).toBe("wide");
    const dense = chart("长序列");
    if (dense.layout.type === "chart") dense.layout.categories = Array.from({length:24},(_,i)=>String(i));
    expect(composeAnswer({...base,body,parts:[dense]}).sections[0].adaptive).toBe("wide");
    expect(composeAnswer({...base,body,parts:[dense,...parts]}).sections[0].adaptive).toBe("grid");
  });
});

describe("semantic report fallback", ()=>{
  const heading = "## 财报摘要";
  const short = "营收比上一季度多。";
  const peers = "利润与现金流都增加。";
  const body = `${heading}\n\n整体结论和数据来源。\n\n## 营收\n\n${short}\n\n## 利润与现金流\n\n${peers}\n\n## 口径\n\n本例使用虚构数据。`;
  const parts = [chart("营收"),chart("利润"),chart("现金流")];
  it("organizes default roles from uniquely matched chapters, keeping original text", ()=>{
    const out = composeAnswer({...base,body,parts});
    expect(out.wideRail).toBe(true);
    expect(out.sections.map(({layout,slots,prose})=>[layout,slots.map(s=>s.title),prose ? body.slice(prose.start,prose.end).trim() : ""]))
      .toEqual([["lead",["营收"],short],["reading",["利润","现金流"],""]]);
  });
  it("pairs text after an implicit marker, while honoring a deliberate reading layout", ()=>{
    const intro = "<!-- yunyi-report -->\n\n## 指标\n\n";
    const marker = (extra = "")=>`<!-- yunyi-figures: {"figures":["营收"]${extra}} -->\n\n`;
    const sample = intro + marker() + short + "\n\n## 来源\n\n[公开资料](https://example.com)";
    const out = composeAnswer({...base,body:sample,parts:[chart("营收")]});
    expect(out.sections[0].layout).toBe("lead");
    expect(sample.slice(out.sections[0].prose?.start,out.sections[0].prose?.end).trim()).toBe(short);
    const manual = composeAnswer({...base,body:intro+marker(',"layout":"reading"')+short,parts:[chart("营收")]});
    expect(manual.wideRail).toBe(false);
  });
  it("never replaces a user's width, groups unrelated charts, or absorbs structural Markdown", ()=>{
    const edited = composeAnswer({...base,body,parts,edits:{widths:{"营收":"reading"}}});
    expect(edited.sections.find(s=>s.slots[0].title==="营收")).toMatchObject({layout:"reading"});
    const unpaired = composeAnswer({...base,body:body.replace("## 利润与现金流","## 两份材料")
      .replace(peers,"不具备对应关系。"),parts});
    expect(unpaired.sections.some(s=>s.layout==="compare")).toBe(false);
    const incompatible = chart("现金流");
    if (incompatible.layout.type === "chart") incompatible.layout.categories = ["年度一","年度二"];
    expect(composeAnswer({...base,body,parts:[...parts.slice(0,2),incompatible]}).sections.some(s=>s.layout==="compare")).toBe(false);
    const long = composeAnswer({...base,body:body.replace(short,"> 引用中的营收。"),parts});
    expect(long.sections.find(s=>s.slots[0].title==="营收")?.prose).toBeUndefined();
  });
  it("keeps an explicitly positioned chart in its chapter", ()=>{
    const sample = "<!-- yunyi-report -->\n\n## 营收\n\n" + short + "\n\n## 风险\n\n仅供示例。";
    const start = sample.indexOf("## 风险");
    const later = start + "## 风险\n\n".length;
    const out = composeAnswer({...base,body:sample,parts:[chart("营收",start),chart("承诺",later)]});
    expect(out.sections[0]).toMatchObject({start,layout:"lead"});
    expect(out.sections[1]).toMatchObject({start:later,supplemental:false});
  });
});

describe("figure reading units",()=>{
  const marker = '## 对照\n\n<!-- yunyi-figures: {"figures":["营收","利润"],"layout":"compare","context":"财季不同","insights":{"营收":"左图解释。","利润":"右图解释。","未交付":"不呈现"}} -->\n\n详细正文。';
  it("binds each short explanation to a validated figure and retains the analysis after the marker",()=>{
    const result=composeAnswer({...base,body:marker,parts:[chart("营收"),chart("利润")]});
    const section=result.sections[0];
    expect(section.context).toBe("财季不同");
    expect(section.slots.map(x=>[x.title,x.insight])).toEqual([["营收","左图解释。"],["利润","右图解释。"]]);
    expect(marker.slice(section.end).trim()).toBe("详细正文。");
  });
  it("only merges grouped-bar legends when both labels and default color roles match",()=>{
    const parts=[chart("营收"),chart("利润")];
    const set=(index:number, labels:string[])=>{
      const plot=parts[index].layout;
      if(plot.type==="chart") plot.series=labels.map(label=>({label,values:[9,12]}));
    };
    set(0,["公司甲","公司乙"]);set(1,["公司甲","公司乙"]);
    const slots=composeAnswer({...base,body:marker,parts}).sections[0].slots;
    expect(sharedBarLegend(slots,parts)).toEqual({labels:["公司甲","公司乙"],palette:"purple"});
    set(1,["公司乙","公司甲"]);
    expect(sharedBarLegend(slots,parts)).toBeUndefined();
    set(1,["公司甲","公司乙"]);
    const plot=parts[1].layout;
    if(plot.type==="chart") plot.appearance={colors:{"公司甲":"orange"}};
    expect(sharedBarLegend(slots,parts)).toBeUndefined();
  });
});

describe("semantic relationships", () => {
  const relationBody = (spec: object) => "已核对。\n\n## 关键指标\n\n<!-- yunyi-figures: " + JSON.stringify(spec) + " -->\n\n完整分析。";
  it("uses the declared primary and explicit reading order before every peer has arrived", () => {
    const names = ["营收","利润","现金流"];
    const body = relationBody({figures:names,relation:"overview"});
    const pending = composeAnswer({body,parts:[chart("营收")],pending:true,unfinished:true});
    const done = composeAnswer({...base,body,parts:names.map(name=>chart(name))});
    expect(pending.sections[0]).toMatchObject({layout:"overview",slots:names.map(title=>({title}))});
    expect(pending.sections[0].slots.map(s=>s.key)).toEqual(done.sections[0].slots.map(s=>s.key));
    expect(done.wideRail).toBe(true);
    expect(body.slice(done.sections[0].end).trim()).toBe("完整分析。");
  });
  it("groups a verified table beside a chart and never duplicates a block", () => {
    const table: ReplyComponent = {...chart("原始数据"),layout:{type:"table",columns:["季度","营收"],rows:[["Q1","9"],["Q2","12"]]}};
    const body = relationBody({figures:["营收","原始数据"],relation:"support",share:8})
      + "\n\n" + relationBody({figures:["营收","虚构表"],relation:"support",share:99});
    const out = composeAnswer({...base,body,parts:[chart("营收"),table]});
    expect(out.sections[0]).toMatchObject({layout:"support",share:8,slots:[{block:0},{block:1}]});
    expect(out.sections[1].share).toBeUndefined();
    expect(out.sections[1].slots).toEqual([]);
  });
  it("stacks an invalid semantic group without swallowing long prose", () => {
    const body = relationBody({figures:["营收","另一轮图"],relation:"overview",share:8});
    const out = composeAnswer({...base,body,parts:[chart("营收")]});
    expect(out.sections[0]).toMatchObject({layout:"reading",slots:[{block:0}]});
    expect(out.wideRail).toBe(false);
    expect(body.slice(out.sections[0].end).trim()).toBe("完整分析。");
  });
});

describe("safe semantic comparisons", () => {
  const body = '## 同口径对照\n\n<!-- yunyi-figures: {"figures":["甲","乙"],"relation":"compare"} -->\n\n接着读完整分析。';
  const item = (title: string, values: number[], unit = "亿元", categories = ["Q1","Q2"]): ReplyComponent => ({
    ...chart(title), layout:{type:"chart",kind:"bar",x:{label:"季度"},y:{label:`${title}公司营收`,unit},
      categories,series:[{label:title,values}]},
  });
  const a = item("甲",[10,20]), b = item("乙",[80,100]);
  it("keeps a partial group in order and gives a complete compatible pair one scale", () => {
    const partial = composeAnswer({body,parts:[a],pending:true,unfinished:true}).sections[0];
    const complete = composeAnswer({...base,body,parts:[a,b]}).sections[0];
    expect(partial).toMatchObject({layout:"reading",slots:[{key:"slot:甲",block:0},{key:"slot:乙"}]});
    expect(complete).toMatchObject({layout:"compare",comparison:{min:0,max:100,interval:50}});
    expect(partial.slots.map(s=>s.key)).toEqual(complete.slots.map(s=>s.key));
    expect(body.slice(complete.end).trim()).toBe("接着读完整分析。");
  });
  it("keeps mixed units, different periods and missing values in their chapter without a common scale", () => {
    const missing = item("乙", [80,100]);
    if (missing.layout.type === "chart") missing.layout.series[0].values = [null,null];
    for (const peer of [item("乙",[80,100],"%"),item("乙",[80,100],"亿元",["Q2","Q3"]),missing]) {
      expect(composeAnswer({...base,body,parts:[a,peer]}).sections[0]).toMatchObject({
        layout:"reading",comparison:undefined,slots:[{key:"slot:甲"},{key:"slot:乙"}],
      });
    }
  });
  it("preserves a local user's explicit move or width rather than enforcing the comparison", () => {
    const out = composeAnswer({...base,body,parts:[a,b],edits:{widths:{甲:"wide"}}}).sections[0];
    expect(out).toMatchObject({layout:"reading",comparison:undefined,slots:[{key:"slot:甲",width:"wide"},{key:"slot:乙"}]});
  });
});

describe("spatial canvas", () => {
  const names = ["营收", "净利润", "经营现金流"];
  const detail = "## 经营质量\n这段长分析保留在证据之后。\n\n## 主要来源\n[测试来源](https://example.com)";
  const brief = "规模在增长，经营质量仍有压力。\n\n";
  const marker = '<!-- yunyi-figures: {"figures":["营收","净利润","经营现金流"],"relation":"canvas"} -->';
  const body = brief + marker + "\n\n" + detail;

  it("anchors three stable slots before detailed analysis, and focuses a member without reordering", () => {
    const pending = composeAnswer({ body, parts:[chart(names[0])], plan:names, pending:true, unfinished:true });
    const done = composeAnswer({...base,body,parts:names.map(title=>chart(title)),edits:{focus:"净利润"}});
    expect(done.wideRail).toBe(true);
    expect(done.sections[0]).toMatchObject({layout:"canvas",start:brief.length,focus:"净利润"});
    expect(done.sections[0].end).toBeLessThan(body.indexOf("## 经营质量"));
    expect(done.sections[0].slots.map(slot=>slot.key)).toEqual(pending.sections[0].slots.map(slot=>slot.key));
    expect(done.sections[0].slots.map(slot=>slot.title)).toEqual(names);
  });

  it("keeps unlocated chart evidence explicit below narrative, without widening it as a gallery", () => {
    const out = composeAnswer({...base,body:brief+detail,parts:names.map(title=>chart(title)),plan:names});
    expect(out.sections).toHaveLength(1);
    expect(out.sections[0]).toMatchObject({layout:"reading",supplemental:true});
    expect(out.sections[0].adaptive).toBeUndefined();
    expect(out.sections[0].slots.map(slot=>slot.title)).toEqual(names);
  });
});

describe("desktop composition with checked slots",()=>{
  const titles=["甲","乙","丙"];
  const description={figures:titles,relation:"composition",takeaway:"先看乙的变化。",placements:[
    {item:"乙",col:1,span:8,row:1,rows:2},{item:"$reading",col:9,span:4,row:1,rows:1},
    {item:"丙",col:9,span:4,row:2,rows:1},{item:"甲",col:1,span:5,row:3,rows:1},
  ]};
  const body="开场。\n\n<!-- yunyi-figures: "+JSON.stringify(description)+" -->\n\n详细分析。";
  it("keeps the first confirmed plot in its authored position and reserves known peers",()=>{
    const initial=composeAnswer({body,parts:[chart("乙")],plan:titles,pending:true,unfinished:true});
    const done=composeAnswer({...base,body,parts:titles.map(t=>chart(t))});
    expect(initial.sections[0].placements).toEqual(done.sections[0].placements);
    expect(initial.sections[0].slots.map(s=>s.key)).toEqual(done.sections[0].slots.map(s=>s.key));
    expect(initial.sections[0].slots.map(s=>s.block)).toEqual([undefined,0,undefined]);
    expect(done.wideRail).toBe(true);
  });
  it("promotes only the explicitly enlarged chart and keeps the relative geometry of peers",()=>{
    const result=composeAnswer({...base,body,parts:titles.map(t=>chart(t)),edits:{widths:{"丙":"wide"}}});
    expect(result.sections[0].layout).toBe("composition");
    expect(result.sections[0].placements?.[0]).toMatchObject({item:"丙",col:1,span:12,row:1});
    expect(result.sections[0].placements?.find(p=>p.item==="乙")).toMatchObject({row:2,span:8});
  });
});

it("keeps evidence prose inline by Unicode length without stealing the next chapter", () => {
  const text = "解释第一段😀。\n\n解释第二段。";
  const marker = JSON.stringify({figures:["甲"],relation:"composition",skeleton:"evidence",
    proseLength:Array.from(text).length,placements:[
      {item:"$reading",col:1,span:7,row:1,rows:1}, {item:"甲",col:8,span:5,row:1,rows:1}
    ]});
  const body = `简短开场。\n\n<!-- yunyi-figures: ${marker} -->\n\n${text}\n\n## 来源\n保留来源。`;
  const state = composeAnswer({body,parts:[],plan:["甲"],pending:true,unfinished:true});
  const first = state.sections[0];
  expect(first.skeleton).toBe("evidence");
  expect(body.slice(first.prose?.start,first.prose?.end)).toBe(text);
  expect(body.slice(first.prose?.end)).toContain("来源");
});

describe("comparison overview",()=>{
  const parts: ReplyComponent[] = [
    ["营收",[100,120,130]], ["利润",[20,18,14]], ["现金流",[25,22,19]],
  ].map(([title,values])=>({type:"panel",title:title as string,state:[],computed:[],layout:{type:"chart",kind:"line",
    x:{label:"年份"},y:{label:"金额",unit:"亿元"},categories:["2023","2024","2025"],series:[{label:title as string,values:values as number[]}]}}));
  const slots=parts.map(({title},block)=>({key:title,title,block}));
  it("recognizes intentionally equal contiguous authored plots without a named skeleton",()=>{
    const cells=slots.map((slot,i)=>({item:slot.title,col:i*4+1,span:4,row:2,rows:1}));
    expect(isComparisonPlan(undefined,cells)).toBe(true);
    expect(isComparisonPlan("focus",cells)).toBe(false);
    expect(isComparisonPlan(undefined,[...cells.slice(0,2), {...cells[2],row:3}])).toBe(false);
    expect(isComparisonPlan(undefined,undefined)).toBe(false);
  });
  it("computes cumulative changes from supplied endpoints without mutating the data",()=>{
    expect(comparisonChanges(slots,parts)?.map(row=>row?.change)).toEqual([.3,-.3,-.24]);
    expect(parts[0].layout).toMatchObject({series:[{values:[100,120,130]}]});
  });
  it("fails closed for invalid or non-chronological static series",()=>{
    const current = parts[0].layout;
    if (current.type !== "chart") throw new Error("chart fixture");
    for (const layout of [
      {...current,categories:["最新","中期","更早"]},
      {...current,categories:["2023","2025","2024"]},
      {...current,y:{label:"百分比",unit:"%"}},
      {...current,series:[{label:"营收", values:[0,12,8]}]},
      {...current,series:[{label:"营收", values:[1,null,8]}]},
    ]) expect(comparisonChanges(slots,[{...parts[0],layout},...parts.slice(1)])).toBeUndefined();
  });
});

describe("visual companion only reserves a column for substantive reading", () => {
  const flow: ReplyComponent = {type:"panel",title:"流程",state:[],computed:[],layout:{
    type:"diagram",kind:"flow",flowLanes:2,
    nodes:["a","b","c","d","e"].map((id,i)=>({id,label:id,rank:i, lane:i%2})),
    edges:[{from:"a",to:"b"},{from:"a",to:"c"},{from:"b",to:"d"},{from:"c",to:"e"}],
  }};
  it("only permits a bounded dense vertical diagram to share a wide report", () => {
    if (flow.layout.type !== "diagram") throw Error("invalid fixture");
    const layout = {...flow.layout,flowLanes:3 as const};
    expect(denseFlowCompanionLanes({...flow,layout})).toBe(3);
    expect(denseFlowCompanionLanes({...flow,layout:{...layout,flowLanes:4}})).toBeUndefined();
    expect(denseFlowCompanionLanes({...flow,layout:{...layout,direction:"right"}})).toBeUndefined();
  });
  it("handles a branched tall diagram as well as a standard chart", () => {
    expect(figureCompanionMode(flow,"短图注。")).toBe("caption");
    expect(figureCompanionMode(flow,"说明替代与补充如何发生。".repeat(12))).toBe("commentary");
    expect(figureCompanionMode(flow,"替代与增强。",2)).toBe("commentary");
    expect(figureCompanionMode(chart("营收"),"短图注。")).toBe("caption");
    expect(figureCompanionMode(undefined,"等待图")).toBeUndefined();
  });
});
