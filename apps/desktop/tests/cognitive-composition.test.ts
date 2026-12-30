import type { ReplyComponent } from "../src/contracts/panel";
import { expect, it } from "vitest";
import { diagramNarrationPlacement, composeAnswer, figureAnnotation } from "../src/answerComposition";
import { reportPlotSpace } from "../src/openui/figureAnchors";

const diagram: ReplyComponent = {type:"panel",title:"执行飞轮",state:[],computed:[],layout:{
  type:"diagram",kind:"flow",direction:"down",nodes:[{id:"one",label:"准备"},{id:"two",label:"执行"}],edges:[{from:"one",to:"two"}],
}};
const mark = (data: object)=>"<!-- yunyi-figures: "+JSON.stringify(data)+" -->";
const compose = (body:string, parts: ReplyComponent[]) => composeAnswer({body,parts,pending:false,unfinished:false});

it("uses the same evidence composition for any native evidence and preserves pure reading", ()=>{
  expect(compose("仅有一段。",[])).toEqual({sections:[],notes:new Map(),wideRail:false,hasEvidence:false});
  const unbound = compose("附近没有明确解释。",[diagram]);
  expect(unbound.hasEvidence).toBe(true);
  expect(unbound.sections[0]).toMatchObject({layout:"reading",adaptive:"single",start:9});
  const bound = compose("先看判断。\n\n## 执行飞轮\n\n工具调用记录形成反馈。\n\n## 详细说明\n\n这里是长说明。",[diagram]);
  expect(bound.sections[0]).toMatchObject({layout:"lead",prose:{start:expect.any(Number),end:expect.any(Number)}});
  expect(bound.wideRail).toBe(true);
});

it("does not move a chart past its explicit inline position to chase a possible explanation",()=>{
  const out=compose("单独开头。\n\n## 执行飞轮\n\n工具调用记录形成反馈。",[{...diagram,after:6}]);
  expect(out.sections[0].start).toBe(6);
  expect(out.sections[0].prose).toBeUndefined();
  expect(reportPlotSpace({...diagram.layout,direction:"right"} as typeof diagram.layout)).toBe("wide");
});

it("only attaches annotations to an existing validated node or observed finite category",()=>{
  const [section] = compose(mark({figures:["执行飞轮"],relation:"explain",note:"流程说明",
    annotations:[{figure:"执行飞轮",node:"two",text:"执行完成"}]}),[diagram]).sections;
  expect(section.slots[0].annotation).toEqual({node:"two",text:"执行完成"});
  expect(figureAnnotation(diagram,{node:"missing",text:"不可展示"})).toBeUndefined();
  const bars: ReplyComponent={type:"panel",title:"数据",state:[],computed:[],layout:{
    type:"chart",kind:"bar",x:{label:"期别"},categories:["甲","乙"],series:[{label:"收入",values:[0,null]}],
  }};
  expect(figureAnnotation(bars,{series:"收入",category:"甲",text:"实际零值"})).toBeTruthy();
  expect(figureAnnotation(bars,{series:"收入",category:"乙",text:"没有值"})).toBeUndefined();
});

it("keeps a brief note in a tall flow's module, lets substantive explanation use columns",()=>{
  const chain={...diagram,layout:{type:"diagram",kind:"flow",direction:"down",
    nodes:Array.from({length:5},(_,i)=>({id:`n${i}`,label:`阶段${i}`})),
    edges:Array.from({length:4},(_,i)=>({from:`n${i}`,to:`n${i+1}`}))}} satisfies ReplyComponent;
  expect(diagramNarrationPlacement(chain,"只需一条注释。")).toBe("compact");
  expect(diagramNarrationPlacement(chain,"这是足够长的解读。".repeat(15))).toBe("slim");
  expect(diagramNarrationPlacement({...chain,layout:{...chain.layout,direction:"right"}},"短注")).toBeUndefined();
});
