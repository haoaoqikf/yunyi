import type { ChatMessage } from "../src/contracts/conversation";
import {describe,expect,it} from "vitest";
import {contentCommand, contextualTarget, editLayout, initialLayout, layoutCommand, needsLayoutPlanner, opensChart} from "../src/contentNavigation";

const answer = {id:10, role:"云仪", status:"完成", reply_to:null, item:null, detail:{},
  created:"2026-12-15 09:00:00",body:"财报见 [来源](https://example.org/filing)。"} satisfies ChatMessage;

describe("in-app content navigation",()=>{
  it("opens clearly referenced generated pages and checks stored link provenance",()=>{
    const command = contentCommand("打开刚才生成的网页");
    expect(command?.recent).toBe(true);
    expect(command?.placement).toBe("temporary");
    expect(contextualTarget(command!,[answer])).toEqual({kind:"web",url:"https://example.org/filing",source:10});
    const ref = {id:"test",kind:"web",version:1,name:"分析.html"} as const;
    expect(contextualTarget(contentCommand("打开分析.html 并排看")!,[{...answer,resources:[ref]}]))
      .toEqual({kind:"resource",id:"test",version:1});
  });
  it("opens the original from the displayed answer on the right", () => {
    const command = contentCommand("右边打开原文");
    expect(command).toMatchObject({kind:"source", placement:"compare", recent:true});
    expect(contextualTarget(command!,[answer,{...answer,id:11,body:"https://example.org/unrelated"}], undefined, 10))
      .toEqual({kind:"web",url:"https://example.org/filing",source:10});
    const ref = {id:"doc",kind:"pdf",version:2,name:"核对材料.pdf"} as const;
    expect(contextualTarget(command!,[{...answer,body:"见附件",resources:[ref]}]))
      .toEqual({kind:"resource",id:"doc",version:2});
    expect(contextualTarget(command!,[{...answer,resources:[ref]}])).toBeUndefined();
    expect(contentCommand("右边打开原文，再总结现金流")).toBeNull();
    expect(layoutCommand("只看原文")).toBe("temporary");
  });
  it("does not convert generation, exporting, or instruction examples into read-only navigation",()=>{
    for (const text of ["重新生成一个网页", "如何在云仪打开网页", "打开网页并导出", "不要打开网页", "试着生成这个网页，看看能不能保存。",
      "直接帮我生成一个网页，打开看看", "请先制作网页，再打开看看"]) {
      expect(contentCommand(text)).toBeNull();
    }
    expect(contentCommand("分析营收变化，旁边打开研究原文.pdf")).toBeNull();
    expect(contentCommand("打开 https://example.org/filing 顺便对照")).toMatchObject({placement:"compare"});
    expect(contentCommand("先不看这个，打开 https://example.org/filing")).toMatchObject({placement:"switch"});
  });
  it("keeps additional work in a compound request instead of executing only its view change",()=> {
    for (const text of [
      "打开 https://example.org/filing，然后帮我总结脚注",
      "打开这份财报，分析一下公司的现金流",
      "打开网页并总结关键数字",
    ]) expect(contentCommand(text), text).toBeNull();
    for (const text of [
      "把网页移到下面，然后解释营收变化",
      "网页并排，同时帮我计算同比",
      "恢复上次的布局，再对比两家公司",
      "只看网页，并把结果导出",
    ]) expect(layoutCommand(text), text).toBeUndefined();
    expect(needsLayoutPlanner("调整一下布局，再总结一下结论")).toBe(false);
    expect(layoutCommand("网页放在旁边，方便对照")).toBe("compare");
  });
  it("adjusts only layout, with bounded widths and a separate undo action",()=>{
    expect(layoutCommand("网页宽一点")).toBe("wider");
    expect(layoutCommand("原文移到图表下面")).toBe("stack");
    expect(layoutCommand("恢复刚才的布局")).toBe("undo");
    expect(layoutCommand("并排看")).toBe("compare");
    expect(opensChart("展开刚才的对比图")).toBe(true);
    expect(opensChart("展开这个图，然后按地区重新统计")).toBe(false);
    for (const command of ["只看最近五年", "展开刚才的对比图", "请对比两种交付趋势，展开对比图"]) {
      expect(layoutCommand(command)).toBeUndefined();
    }
    expect(needsLayoutPlanner("把这两块布局重新整理一下")).toBe(true);
    expect(editLayout(initialLayout,"wider")).toEqual({placement:"compare",share:56});
    expect(editLayout({placement:"stack",share:65},"wider")).toEqual({placement:"stack",share:66});
  });
});

it("保留网页地址内部的小括号，仅剔除句子和 Markdown 的外括号", () => {
  const url = "https://example.org/spec_(guide)";
  expect(contentCommand(`打开（${url}）`)?.url).toBe(url);
  expect(contextualTarget(contentCommand("查看原文")!,[{...answer,body:`参见 [指南](${url})。`}]))
    .toEqual({kind:"web",url,source:10});
});
it("按文件名打开当前结果引用的版本，同名无关资源仍保留选项", () => {
  const original = {id:"doc",kind:"pdf",version:1,name:"核对.pdf"} as const;
  const current = {...original,version:2};
  const command = contentCommand("打开核对.pdf")!;
  const withVersions = [{...answer,resources:[original]},{...answer,id:11,resources:[current]}];
  expect(contextualTarget(command,withVersions,undefined,11)).toEqual({kind:"resource",id:"doc",version:2});
  expect(contextualTarget(command,[...withVersions,{...answer,id:12,resources:[{...current,id:"other"}]}],undefined,11)).toBeUndefined();
});
it("带问号的布局询问不直接改变打开的页面", () => {
  expect(layoutCommand("网页能不能宽一点？")).toBeUndefined();
  expect(layoutCommand("把网页挪到下面？")).toBeUndefined();
  expect(layoutCommand("恢复之前的布局？")).toBeUndefined();
  expect(layoutCommand("网页宽一点。")).toBe("wider");
});
