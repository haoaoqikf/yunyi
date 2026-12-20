import { describe, expect, it } from "vitest";
import { composeAnswer } from "./answerComposition";
import { planReportRegions } from "./reportRegions";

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
