// @vitest-environment jsdom
import type { ChatMessage } from "../src/contracts/conversation";
import type { ReplyComponent } from "../src/contracts/panel";
import { act, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ReplyStream } from "../src/StreamingReply";
import { MessageContent } from "../src/reply/MessageContent";
import { figureAnchors, inferFigureAnchors } from "../src/openui/figureAnchors";

vi.mock("../src/ReplyCard", () => ({
  ReplyCard: ({part}: {part: ReplyComponent}) => <button>{part.title}</button>,
}));

const mark = '<!-- yunyi-figures: ["营收","利润图"] -->';
const report = "<!-- yunyi-report -->\n\n";
const opening = report + "盈利改善。";
const operating = opening + "\n\n## 盈利能力\n\n两项指标可以对照。\n\n" + mark;
const risk = operating + '\n\n## 风险\n\n关注表外承诺。\n\n<!-- yunyi-figures: ["承诺"] -->';

function chart(title:string): ReplyComponent {
  return {type:"panel", title, state:[], computed:[], layout:{type:"chart",kind:"bar",x:{label:"季度"},
    y:{label:title},categories:["Q1","Q2"],series:[{label:title,values:[1,2]}]}};
}

it("recognizes bounded standalone placements and leaves examples in code", () => {
  const body = "😀段落\n\n" + mark + "\n\n```html\n" + mark + "\n```\n" +
    '<!-- yunyi-figures: ["坏",1] -->\n<!-- yunyi-figures: ["未完"';
  const result = figureAnchors(body);
  expect(result).toHaveLength(1);
  expect(body.slice(result[0].start, result[0].end)).toBe(mark);
  expect(result[0].titles).toEqual(["营收","利润图"]);
});

it("keeps planned charts in their sections, independent of arrival order", () => {
  const stream = new ReplyStream();
  const question = 83;
  const message:ChatMessage = {id:-question,reply_to:question, role:"云仪",body:"",status:"生成中",
    item:null,created:"",detail:{}};
  const props = {stream, onGrow: vi.fn(), onOpen: vi.fn(), visible: true, mainWorkspace:true};
  const {container,rerender} = render(<MessageContent {...props} message={message}/>);
  const plan = ["营收","利润图","承诺"];
  const update = (seq:number, body:string, components:ReplyComponent[]) =>
    act(()=>stream.receive({question,seq,visual_plan:plan,body,components}));
  update(1,opening,[chart("承诺")]);
  expect(screen.getByText("盈利改善。")).toBeTruthy();
  expect(screen.queryByText("承诺")).toBeNull();
  update(2,operating,[chart("承诺")]);
  const slot = container.querySelector('[data-chart-slot="营收"]');
  expect(slot?.textContent).toContain("等待数据");
  const title = screen.getByText("盈利能力");
  update(3,risk,[chart("承诺"),chart("营收")]);
  expect(screen.getByText("盈利能力")).toBe(title);
  expect(container.querySelector('[data-chart-slot="营收"]')).toBe(slot);
  expect(slot?.textContent).toBe("营收");
  expect([...container.querySelectorAll("h2,[data-chart-slot]")].map(el=>el.getAttribute("data-chart-slot") ?? el.textContent))
    .toEqual(["盈利能力","营收","利润图","风险","承诺"]);
  const final:ChatMessage = {...message,id:84,status:"完成",body:risk,
    detail:{visual_plan:plan,components:[chart("承诺"),chart("营收"),chart("附表")]}};
  rerender(<MessageContent {...props} message={final}/>);
  expect(container.querySelector('[data-chart-slot="营收"]')).toBe(slot);
  expect(screen.getByText("未生成")).toBeTruthy();
  expect(screen.getByRole("region",{name:"补充图表"}).textContent).toContain("附表");
  expect(container.textContent).not.toContain("yunyi-figures");
});

it("places only uniquely supported figures when the model leaves a Markdown report without placements", () => {
  const prose = "开头提到营收、净利润和现金流。\n\n## 经营增长\n\n"
    + "|指标|金额|\n|---|---|\n|营收（亿元）|100|\n|净利润（亿元）|20|\n\n"
    + "也受净利率影响。\n\n## 现金流质量\n\n现金流高于净利润，同样受净利率影响。";
  const found = inferFigureAnchors(prose, [
    {title:"经营现金流",labels:["现金流"]}, {title:"收入变化",labels:["营收"]},
    {title:"盈利变化",labels:["净利润"]}, {title:"低置信补充",labels:["净利率"]},
  ]);
  expect(found.map(anchor=>anchor.titles)).toEqual([["收入变化","盈利变化"],["经营现金流"]]);
  expect(prose.slice(found[0].start)).toMatch(/^## 现金流质量/);
  expect(found[1].start).toBe(prose.length);
});

it("never hoists native inline charts which already have a checked paragraph position", () => {
  const intro = "## 盈利\n\n营收增长。";
  const prose = intro + "\n\n## 风险\n\n现金流与风险。";
  const message:ChatMessage = {id:85,reply_to:83, role:"云仪",body:prose,status:"完成", item:null,created:"",
    detail:{components:[{...chart("营收"),after:Array.from(intro).length},
      {...chart("现金流"),after:Array.from(prose).length}],visual_plan:["营收","现金流"]}};
  const {container}=render(<MessageContent message={message} stream={new ReplyStream()} onGrow={vi.fn()}
    onOpen={vi.fn()} visible mainWorkspace />);
  expect([...container.querySelectorAll("h2,button")].map(el=>el.textContent))
    .toEqual(["盈利","营收","风险","现金流"]);
});

it("lets only explicitly named local sections break out of the reading lane", () => {
  const hints = `${opening}

## 经营

相关说明。

<!-- yunyi-figures: {"figures":["营收","利润图"],"layout":"reading"} -->

## 比较

相关说明。

<!-- yunyi-figures: {"figures":["同比","环比"],"layout":"compare"} -->

## 全宽

相关说明。

<!-- yunyi-figures: {"figures":["明细"],"layout":"wide"} -->
`;
  const message:ChatMessage = {id:84,role:"云仪",body:hints,status:"完成",item:null,created:"",
    detail:{visual_plan:["营收","利润图","同比","环比","明细"],
      components:["营收","利润图","同比","环比","明细"].map(chart)}};
  const {container}=render(<MessageContent message={message} stream={new ReplyStream()} onGrow={vi.fn()}
    onOpen={vi.fn()} visible mainWorkspace />);
  expect([...container.querySelectorAll("[data-figure-layout]")].map(el=>el.getAttribute("data-figure-layout")))
    .toEqual(["reading","compare","wide"]);
  expect(container.querySelectorAll("[data-paired]")).toHaveLength(1);
  expect(container.querySelector('.reply-result[data-card-rail] .reply-section-figures[data-paired]')).not.toBeNull();
  const reading = container.querySelector('.reply-section-figures[data-figure-layout="reading"]')!;
  expect([...reading.querySelectorAll("[data-chart-slot]")].map(el=>el.getAttribute("data-chart-slot"))).toEqual(["营收","利润图"]);
  expect(reading.matches("[data-paired],[data-side-by-side],[data-figure-gallery]")).toBe(false);
  expect(figureAnchors('<!-- yunyi-figures: {"figures":["营收"],"layout":"magic"} -->')[0].layout)
    .toBe("reading");
});

it("moves an existing chart beneath a named figure without remounting the chart", () => {
  const message:ChatMessage = {id:84,role:"云仪",body:risk,status:"完成",item:null,created:"",
    detail:{visual_plan:["营收","利润图","承诺"], components:["营收","利润图","承诺"].map(chart)}};
  const props = {stream:new ReplyStream(), onGrow:vi.fn(), onOpen:vi.fn(), visible:true, mainWorkspace:true};
  const {container,rerender} = render(<MessageContent {...props} message={message}/>);
  const figure = within(container).getByRole("button",{name:"承诺"});
  rerender(<MessageContent {...props} message={{...message,detail:{...message.detail,
    figure_layout_edits:{after:[{figure:"承诺",anchor:"营收"}],widths:{"承诺":"wide"}}}}}/>);
  expect(within(container).getByRole("button",{name:"承诺"})).toBe(figure);
  expect(figure.closest("[data-figure-layout]")?.getAttribute("data-figure-layout")).toBe("wide");
  expect([...container.querySelectorAll("h2,[data-chart-slot]")].map(el=>el.getAttribute("data-chart-slot") ?? el.textContent))
    .toEqual(["盈利能力","营收","承诺","利润图","风险"]);
});

function flow(title: string, direction: "down" | "right" = "down"): ReplyComponent {
  return {type:"panel", title, state:[], computed:[], layout:{type:"diagram",kind:"flow",direction,
    nodes:Array.from({length:7},(_,i)=>({id:`n${i}`,label:`步骤${i}`})),
    edges:Array.from({length:6},(_,i)=>({from:`n${i}`,to:`n${i+1}`}))}};
}
const figureMark = (payload: object) => "<!-- yunyi-figures: "+JSON.stringify(payload)+" -->";

it("plans a single native diagram with a close explanation and keeps it filled in the same slot", () => {
  const stream = new ReplyStream();
  const question = 62;
  const {container} = render(<MessageContent stream={stream} message={{id:-question, reply_to:question, role:"云仪",body:"",
    status:"生成中",item:null,created:"",detail:{}}} onGrow={vi.fn()} onOpen={vi.fn()} visible mainWorkspace />);
  const body = ["先看核心机制。",figureMark({figures:["执行飞轮"],relation:"explain",takeaway:"数据形成反馈",note:"右侧回路连接了执行与模型。"}),"详细分析留在下面。"].join("\n\n");
  act(()=>stream.receive({question,seq:1,body,components:[]}));
  const slot = container.querySelector('[data-chart-slot="执行飞轮"]');
  expect(slot?.textContent).toContain("等待数据");
  act(()=>stream.receive({question,seq:2,body,components:[flow("执行飞轮")]}));
  expect(container.querySelector('[data-chart-slot="执行飞轮"]')).toBe(slot);
  const group = container.querySelector('[data-feature]');
  expect(group?.textContent).toContain("右侧回路连接了执行与模型。");
  expect(group?.contains(slot)).toBe(true);
  expect(group?.textContent).not.toContain("详细分析");
  expect(slot?.hasAttribute("data-dense-plot")).toBe(false);
});

it("compiles nested main/column trees into validated reusable cells", () => {
  const input = {figures:["执行飞轮","辅助数据"],relation:"composition",note:"右侧解释",
    tree:{kind:"main",children:[{item:"执行飞轮"},{kind:"column",children:[{item:"$reading"},{item:"辅助数据"}]}]}};
  const [anchor] = figureAnchors(figureMark(input));
  expect(anchor.placements).toMatchObject([
    {item:"执行飞轮",col:1,span:8,row:1,rows:2},
    {item:"$reading",col:9,span:4,row:1,rows:1},
    {item:"辅助数据",col:9,span:4,row:2,rows:1},
  ]);
  const bad = {...input,tree:{kind:"row",children:[{item:"执行飞轮"},{item:"执行飞轮"},{item:"$reading"}]}};
  expect(figureAnchors(figureMark(bad))[0].placements).toBeUndefined();
});
