import {describe,it,expect} from "vitest";
import {markdownUnits,markdownRows,preserveAnswerFormat,markdownResourceUrls} from "./markdownLayout";
import {tableGeometry,panelMeasure,hasVisualContent} from "./contentMeasure";
import {fitRows} from "./pageLayout";

const table="| 指标 | Opus 5.6 | Opus 5.5 | Sonnet 5.6 | Sonnet 5.5 |\n| --- | --- | --- | --- | --- |\n| FrontierCode 2.0 | 57.6% | 47.3% | 52.1% | 42.2% |\n| Terminal-Bench 4.1 | 73.0% | 69.2% | 67.9% | 68.8% |";
describe("unified content geometry",()=>{
  it("projects the same five-column table as evidence with a compact intrinsic width and adjacent prose",()=>{
    const body="核心结论。\n\n"+table+"\n\n数据解读：表现有所改善。\n\n来源：[原文](https://example.com)";
    const units=markdownUnits(body)!;
    expect(units.map(u=>u.kind)).toEqual(["text","table","text","text"]);
    const row=markdownRows(units)[1];
    expect(row.map(u=>u.kind)).toEqual(["table","text"]);
    expect(row[0].measure.ideal).toBeLessThan(850);
    expect(fitRows(row.map(u=>u.measure),1440,16)[0]).toHaveLength(2);
    expect(fitRows(row.map(u=>u.measure),445,16)).toEqual([[12],[12]]);
    expect(units.map(u=>u.source).join("\n\n")).toBe(body);
  });
  it("preserves code fences, references, GFM inline formatting and explicit original layout",()=>{
    expect(markdownUnits("示例\n\n```md\n"+table+"\n```")).toBeUndefined();
    expect(markdownUnits("只是一段 a | b 文字")).toBeUndefined();
    expect(markdownUnits("![外部](https://example.com/1.png)")).toBeUndefined();
    const source="![说明][image]\n\n**解释** [source][ref]\n\n[image]: resource:valid/1\n[ref]: https://example.com";
    const media=markdownUnits(source,false,href=>href==="resource:valid/1")!;
    expect(media[0].kind).toBe("media");
    expect(media[1].source).toContain("[ref]: https://example.com");
    expect(markdownResourceUrls(source)).toEqual(["resource:valid/1"]);
    expect(markdownResourceUrls("```md\n![not a resource](resource:valid/1)\n```")).toEqual([]);
    expect(preserveAnswerFormat("保留原文格式")).toBe(true);
    expect(preserveAnswerFormat("比较模型表现")).toBe(false);
  });
  it("reserves completed structures while partial tables and fenced samples stay in reading order",()=>{
    expect(markdownUnits("开场\n\n"+table,true)).toBeUndefined();
    expect(markdownUnits("开场\n\n"+table+"\n\n解释正",true)?.some(u=>u.kind==="table")).toBe(true);
    const separate=markdownRows(markdownUnits(table+"\n\n## 不同主题\n\n说明")!);
    expect(separate.map(x=>x.map(u=>u.kind))).toEqual([["table"],["text"],["text"]]);
  });
  it("shares intrinsic widths across native and embedded tables, media and controls",()=>{
    const small=tableGeometry(["指标","甲","乙","丙","丁"],[["营收","10","20","30","40"]]);
    const dense=tableGeometry(Array.from({length:12},(_,i)=>"字段"+i),[Array.from({length:12},()=> "非常长的一段含义解释".repeat(5))]);
    expect(dense.min).toBeGreaterThan(small.min*2);
    expect(small.cells[1].numeric).toBe(true);
    expect(panelMeasure({type:"table",columns:["指标","甲","乙","丙","丁"],rows:[["营收","10","20","30","40"]]}).ideal).toBeGreaterThanOrEqual(small.measure.ideal);
    expect(panelMeasure({type:"image",resource:"resource:valid/1",alt:"示例",size:"sm"}).ideal).toBeLessThan(panelMeasure({type:"image",resource:"resource:valid/1",alt:"示例",size:"lg"}).ideal);
    expect(hasVisualContent({type:"vstack",children:[{type:"slider",bind:"x"}]})).toBe(true);
    expect(hasVisualContent({type:"vstack",children:[{type:"text",text:"说明"}]})).toBe(false);
    expect(panelMeasure({type:"row",children:[{type:"metric",label:"值",value:2},{type:"slider",bind:"x"}]}).min).toBeGreaterThan(400);
  });
});
