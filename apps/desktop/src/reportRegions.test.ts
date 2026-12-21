import { describe, expect, it } from "vitest";
import { composeAnswer } from "./answerComposition";
import { planAnalysisCards, planReportRegions } from "./reportRegions";

const titles = ["主图", "证据", "延伸"];
const slots = [
  {item:"$reading",col:9,span:4,row:1,rows:1},
  {item:"主图",col:1,span:8,row:1,rows:3},
  {item:"证据",col:9,span:4,row:2,rows:1},
  {item:"延伸",col:9,span:4,row:3,rows:1},
];
const plan = (move = false) => {
  const placements = move ? [slots[1],slots[2],slots[0],slots[3]] : slots;
  const marker = JSON.stringify({figures:titles, placements, skeleton:"focus", relation:"composition", note:"与主图相关"});
  const body = `<!-- yunyi-report -->\n\n## 先给结论\n\n## 主要证据\n\n<!-- yunyi-figures: ${marker} -->\n\n## 后续分析\n\n保留原文说明。`;
  const normalized = composeAnswer({body,parts:[],plan:titles,pending:true,unfinished:true});
  return {body,...planReportRegions(body,normalized.sections)};
};

describe("report region plan", ()=>{
  it("reserves judgment, bounded evidence groups and follow-up before data", ()=>{
    const {body,sections,analysis} = plan();
    const entry = [...sections.values()][0];
    expect(body.slice(entry.opening?.start,entry.opening?.end)).toContain("## 先给结论");
    expect(body.slice(entry.heading?.start,entry.heading?.end).trim()).toBe("## 主要证据");
    expect(entry.evidence.groups?.map(group=>[group.role,group.cells.map(cell=>cell.item)])).toEqual([
      ["primary",["$reading","主图"]],["support",["证据"]],["later",["延伸"]],
    ]);
    expect(body.slice(analysis?.start,analysis?.end).trim()).toBe("## 后续分析\n\n保留原文说明。");
  });
  it("does not group by moving a nonadjacent reading cell across another figure", ()=>{
    const entry = [...plan(true).sections.values()][0];
    expect(entry.evidence.groups).toBeUndefined();
    expect(entry.evidence.cells.map(cell=>cell.item)).toEqual(["主图","证据","$reading","延伸"]);
  });
  it("requires a validated explicit marker, not ordinary text or fenced examples", ()=>{
    for (const body of ["## 判断\n\n只有文字。","<!-- yunyi-report -->\n\n```\n<!-- yunyi-figures: [\"主图\"] -->\n```"]) {
      const answer = composeAnswer({body,parts:[],pending:false,unfinished:false});
      expect(planReportRegions(body,answer.sections).sections.size).toBe(0);
    }
  });
});

describe("grouping completed report analysis", () => {
  it("uses sibling headings as independent topics without altering content", () => {
    const tail = "\n\n## 快速判断\n\n检查任务是否可标准化😀。\n\n## 如何应对\n\n确认过程和责任。";
    const plan = planAnalysisCards(tail);
    expect(plan?.layout).toBe("cards");
    expect(plan?.cards.map(({start,end})=>tail.slice(start,end).trim())).toEqual([
      "## 快速判断\n\n检查任务是否可标准化😀。", "## 如何应对\n\n确认过程和责任。",
    ]);
  });
  it("preserves explanatory subsections inside each of two peer cards", () => {
    const tail = "## 判断\n\n### 旧任务\n\n看能否标准化。\n\n### 新场景\n\n检查需求。\n\n## 应对\n\n### 个人\n\n核对责任。";
    const plan = planAnalysisCards(tail);
    expect(plan?.layout).toBe("cards");
    expect(plan?.cards?.map(({start,end})=>tail.slice(start,end).trim())).toEqual([
      "## 判断\n\n### 旧任务\n\n看能否标准化。\n\n### 新场景\n\n检查需求。",
      "## 应对\n\n### 个人\n\n核对责任。",
    ]);
  });
  it("keeps a short common scope note above independent topic cards", () => {
    const tail = "以下为隔离样例。\n\n## 误读\n\n看含义。\n\n## 应对\n\n核对记录。";
    const plan = planAnalysisCards(tail);
    expect(plan).toMatchObject({layout:"cards",heading:{start:0,end:tail.indexOf("## 误读")}});
    expect(plan?.cards).toHaveLength(2);
    expect(planAnalysisCards("第一段前提。\n\n第二段前提。\n\n"+tail)).toBeUndefined();
  });
  it("uses one surface for complementary sections beneath a shared heading", () => {
    const tail = "\n## 续作\n\n### 输入\n\n校验范围。\n\n### 输出\n\n留档。";
    const plan = planAnalysisCards(tail);
    expect(plan).toMatchObject({layout:"shared",heading:{start:1,end:tail.indexOf("### 输入")}});
    expect(plan?.cards).toHaveLength(2);
  });
  it("keeps incomplete or continuous reasoning, reference links and fenced examples out of cards", () => {
    for (const text of ["先说判断。\n\n## 后果\n\n进一步说明。",
      "## 判断\n\n理由。\n\n## 后果",
      "## 推理\n\n先建立约束。\n\n### 过程\n\n下文依赖前提。\n\n### 结果\n\n推得结论。",
      "## 一\n\n引用[链接][ref]。\n\n## 二\n\n[ref]: https://example.com",
      "~~~md\n## 假装第一张\n\n正文\n\n## 假装第二张\n\n正文\n~~~",
      "## 第一张\n\n~~~md\n尚未闭合\n\n## 第二张\n\n正文。"]) {
      expect(planAnalysisCards(text)).toBeUndefined();
    }
  });
});
