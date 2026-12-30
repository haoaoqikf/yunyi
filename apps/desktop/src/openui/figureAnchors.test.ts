import type { PanelNode } from "../contracts/panel";
import { describe, expect, it } from "vitest";
import { figureAnchors, reportPlotSpace } from "./figureAnchors";

const bar = (categories: string[]): PanelNode => ({
  type:"chart",kind:"bar",x:{label:"季度"},categories,
  series:[{label:"营收",values:categories.map((_, i)=>i+1)}],
});

describe("aligned report cards", () => {
  it("keeps compact plots compact and gives dense or long-label plots a whole row", () => {
    expect(reportPlotSpace(bar(["Q1","Q2","Q3","Q4"]))).toBe("compact");
    expect(reportPlotSpace(bar(Array.from({length:60},(_,i)=>`月 ${i+1}`)))).toBe("wide");
    expect(reportPlotSpace(bar(["第一个类别","这是一个非常非常长而且需要完整显示的中文类别标签"]))).toBe("wide");
    expect(reportPlotSpace(bar(["Q1","Q2","Q3","Q4","Q5","Q6","Q7"]))).toBe("regular");
  });
  it("recognizes lead and independent pairs, keeps plain notes, and ignores markup samples in code", () => {
    const example = '<!-- yunyi-figures: {"figures":["营收"],"layout":"lead","takeaway":"150亿元","note":"补充"} -->';
    expect(figureAnchors(`\`\`\`text
${example}
\`\`\`
${example}
<!-- yunyi-figures: {"figures":["利润","现金"],"layout":"pair"} -->`))
      .toMatchObject([{layout:"lead",titles:["营收"],narration:{takeaway:"150亿元",note:"补充"}},
        {layout:"pair",titles:["利润","现金"]}]);
  });
});

it("accepts bounded chart-specific points without replacing or polluting chart references", () => {
  const marker = (points: unknown) => '<!-- yunyi-figures: ' +
    JSON.stringify({figures:["来源图"],relation:"explain",points}) + ' -->';
  const points = [{title:"替代",text:"标准化环节先变。"},{title:"互补",text:"关键判断仍需负责。"}];
  expect(figureAnchors(marker([...points,{title:"无效",text:"<script>"}]))[0]).toMatchObject({titles:["来源图"],narration:{points}});
  expect(figureAnchors(marker([...points,...points]))[0].narration).toBeUndefined();
});
