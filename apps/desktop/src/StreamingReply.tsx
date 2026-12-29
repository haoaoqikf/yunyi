import { PanelMediaContext, panelImageKeys, panelHtmlKeys } from "./panel/media";
import { fullRow, groupMeasure, measureUnit, textMeasure, stackMeasure, companionMeasure, pageGrid, mainGrid, balancedMainWidths, measuredHeight, type Measure } from "./pageLayout";
import { panelMeasure, tableGeometry } from "./contentMeasure";
import { markdownUnits, markdownRows, preserveAnswerFormat, markdownResourceUrls } from "./markdownLayout";
import { arrangeAnswerRegions, documentSections } from "./answerPage";
import { semanticUnits } from "./ui-engine/semantic";
import { semanticGrid } from "./ui-engine/layout/engine";
import { planAnalysisCards, planReportRegions } from "./reportRegions";
import { focusEvidenceValue, focusViewportRoles } from "./openui/focusViewport";
import { readingCell, type CompositionCell } from "./openui/compositionPlacement";
import { Disclosure } from "./design-system/components/Disclosure";
import { Button } from "./design-system/components/Button";
import { call } from "./client";
import {
  Children, cloneElement, isValidElement,
  createContext,
  memo,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { FigureAnnotationContext, FigureInsightContext, SharedFigureLegendContext, SharedFigureScaleContext, SharedFigureSeriesContext } from "./panel/figureActions";
import { ReplyCard } from "./ReplyCard";
import { preserveReplyBlocks, replyBlockKeys } from "./replyBlocks";
import { usePanelFocus } from "./panel/focus";
import { Select } from "./design-system/components/FormControls";
import { canFilterQuarters, canonicalYear, cropChartQuarters, linkedPeriods, type PeriodView, SharedPeriodContext } from "./panel/sharedPeriod";
import Markdown, { type Components } from "react-markdown";
import { textStyleAttributes } from "./design-system/textStyle";
import { ContentMeasure } from "./design-system/components/ContentMeasure";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";
import remend from "remend";
import type {
  AnswerPage,
  AnswerPresentation,
  ChatMessage,
  ReplyComponent,
  ReplySnapshot,
  ResourceReference,
  TimelineData,
  WebEvidence,
} from "./client";
import "./web-evidence.css";
import { allowUrl, findResource, parseResourceHref, resourceKey } from "./resource";
import { InlineVideo, MessageResources, ResourceImage, ResourceChip, VisualReply, WebArtifactCard, standaloneWebArtifact, uniqueResourceLinks, type OpenResource } from "./Resources";
import { jumpToTextParagraph } from "./viewState";
import { WebLink } from "./webLink";
import { splitReplyBlocks } from "./openui/splitReplyBlocks";
import { hasLongBarLabels } from "./design-system/charts/horizontalBarLabels";
import { reportPlotSpace, type FigureAnchor } from "./openui/figureAnchors";
import { diagramNarrationPlacement, denseFlowCompanionLanes, figureCompanionMode, composeAnswer, comparisonChanges, comparisonScale, isComparisonPlan, sharedBarLegend, type AnswerSlot, type FigureScale } from "./answerComposition";

// 流事件只唤醒正在回答的消息，历史页可以包含很长的实验原文。
export class ReplyStream {
  private listeners = new Map<number, Set<() => void>>();
  private latest = new Map<number, ReplySnapshot>();
  private observedAt = new Map<number, number>();
  private sequences = new Map<number, number>();
  private settled = new Map<number, string>();
  revision = 0;

  subscribe(question: number, notify: () => void) {
    const listeners = this.listeners.get(question) ?? new Set<() => void>();
    listeners.add(notify);
    this.listeners.set(question, listeners);
    return () => {
      listeners.delete(notify);
      if (!listeners.size) this.listeners.delete(question);
    };
  }
  private changed(question: number) {
    this.listeners.get(question)?.forEach(notify => notify());
  }
  read(question: number) {
    return this.latest.get(question) ?? null;
  }
  receive(snapshot: ReplySnapshot) {
    if (snapshot.seq <= (this.sequences.get(snapshot.question) ?? -1)) return;
    const status = this.settled.get(snapshot.question);
    if (status) {
      const retry = status === "失败" && !snapshot.body && !snapshot.components.length;
      if (!retry) return;
      this.settled.delete(snapshot.question);
    }
    this.observedAt.set(snapshot.question, ++this.revision);
    this.sequences.set(snapshot.question, snapshot.seq);
    const previous = this.latest.get(snapshot.question);
    const plan = snapshot.visual_plan;
    this.latest.set(snapshot.question, previous ? {
      ...snapshot,
      components: preserveReplyBlocks(previous.components,snapshot.components)!,
      resources: preserveReplyBlocks(previous.resources,snapshot.resources),
      visual_plan: plan && previous.visual_plan?.length === plan.length &&
        plan.every((slot,index)=>slot===previous.visual_plan![index]) ? previous.visual_plan : plan,
    } : snapshot);
    this.changed(snapshot.question);
  }
  reconcile(data: TimelineData, requestedAt: number) {
    const active = new Set((data.streams ?? []).map(frame => frame.question));
    const newerEvent = (question: number) => (this.observedAt.get(question) ?? 0) > requestedAt;
    const finish = (question: number, status: string) => {
      if (newerEvent(question) || active.has(question)) return;
      this.settled.set(question, status);
      if (this.latest.delete(question)) this.changed(question);
      this.observedAt.delete(question);
    };
    for (const message of data.messages) {
      if (message.role === "用户") {
        if (message.status === "发送中") this.settled.delete(message.id);
        else finish(message.id, message.status);
      } else if (message.reply_to != null) {
        finish(message.reply_to, "完成");
      }
    }
    for (const frame of data.streams ?? []) {
      if (newerEvent(frame.question)) continue;
      this.settled.delete(frame.question);
      this.receive(frame);
    }
  }
  reset() {
    const questions = [...this.latest.keys()];
    this.latest.clear();
    this.observedAt.clear();
    this.sequences.clear();
    this.settled.clear();
    this.revision++;
    questions.forEach(question => this.changed(question));
  }
}

export function withPendingReplies(messages: ChatMessage[]) {
  const questions = new Set(messages.filter(message => message.role === "用户").map(message => message.id));
  const byQuestion = new Map<number, ChatMessage[]>();
  for (const message of messages) {
    if (message.role !== "云仪" || message.reply_to == null || !questions.has(message.reply_to)) continue;
    const replies = byQuestion.get(message.reply_to) ?? [];
    replies.push(message);
    byQuestion.set(message.reply_to, replies);
  }
  return messages.flatMap((m) => {
    // 最终回答按原提问定位，完成顺序不能把另一条回答挪到错误位置。
    if (m.role === "云仪" && m.reply_to != null && questions.has(m.reply_to)) return [];
    if (m.role !== "用户") return [m];
    const finished = byQuestion.get(m.id);
    if (finished?.length) return [m, ...finished];
    const partial = m.detail.partial;
    if (!(m.status === "发送中" || m.status === "已取消" || (m.status === "失败" && partial))) return [m];
    const reply: ChatMessage = {
      id: -m.id,
      reply_to: m.id,
      role: "云仪",
      created: m.created,
      item: m.item,
      status: m.status === "发送中" ? "生成中" : (partial ? "回答中断" : "已停止"),
      body: partial?.body ?? "",
      resources: partial?.resources,
      detail: { components: partial?.components, answer_page: partial?.answer_page },
    };
    return [m, reply];
  });
}

import { useChartColors } from "./design-system/charts/theme";

const emptyParts: ReplyComponent[] = [];
const emptyResources: ResourceReference[] = [];
const Card = memo(ReplyCard);

type FigureEdits = import("./client").FigureLayoutEdits;
function figureMeasure(part?: ReplyComponent): Measure {
  if (!part) return fullRow;
  const node = part.layout;
  const density = reportPlotSpace(node);
  if (node.type === "chart" && node.horizontal && hasLongBarLabels(node.categories ?? [])) return fullRow;
  const measure=panelMeasure(node,density,reportPlotSpace);
  if (!part.note || measure===fullRow) return measure;
  const combined=stackMeasure([measure,textMeasure(part.note)]);
  return {...combined,max:measure.max};
}

// Keep the direct children stable as widths change. Text, explicit layouts and
// manual actions delimit runs, so a later card can never jump an intervening block.
function arrangeChapters(nodes: React.ReactNode[], measures: Map<React.ReactNode,Measure>) {
  const result: React.ReactNode[] = [];
  let run: React.ReactNode[] = [];
  const flush = () => {
    if (!run.length) return;
    result.push(<div key={`chapters-${(run[0] as React.ReactElement).key}`} className="reply-chapters"
      data-page-grid ref={pageGrid(run.map(node => measures.get(node)!))}>{run}</div>);
    run = [];
  };
  for (const node of nodes) {
    if (!node) continue;
    if (measures.has(node)) run.push(node);
    else { flush(); result.push(node); }
  }
  flush();
  return result;
}

const cleanPageText = (text: string, seen: Set<string>) => uniqueResourceLinks(text, seen);

// Attach an existing subtree at its new location, rather than unmounting the
// chart and resetting zoom or selection when the user adjusts the layout.
function MovableFigure({ part, block, messageId, unfinished, destinations, insight, annotation, sharedLegend, scale, selectedSeries }: {
  part: ReplyComponent; block: number; messageId?: number; unfinished?: boolean;
  destinations: Map<number, HTMLDivElement>; insight?: string; annotation?: AnswerSlot["annotation"]; sharedLegend?: boolean; scale?: FigureScale; selectedSeries?: string;
}) {
  const [host] = useState(() => Object.assign(document.createElement("div"), {className:"reply-figure-mount"}));
  const {min,max,interval} = scale ?? {};
  const stableScale = useMemo(() => min === undefined || max === undefined || interval === undefined
    ? undefined : {min,max,interval}, [min,max,interval]);
  useLayoutEffect(() => {
    const destination = destinations.get(block);
    if (!destination || host.parentElement === destination) return;
    const active = host.contains(document.activeElement) ? document.activeElement : null;
    destination.appendChild(host);
    if (active instanceof HTMLElement) active.focus({preventScroll: true});
  });
  useLayoutEffect(() => () => host.remove(), [host]);
  return createPortal(<FigureAnnotationContext.Provider value={annotation}><FigureInsightContext.Provider value={insight}>
    <SharedFigureLegendContext.Provider value={Boolean(sharedLegend)}>
      <SharedFigureSeriesContext.Provider value={selectedSeries}>
      <SharedFigureScaleContext.Provider value={stableScale}>
        <Card part={part} messageId={messageId} block={block} inProgress={unfinished} />
      </SharedFigureScaleContext.Provider>
      </SharedFigureSeriesContext.Provider>
    </SharedFigureLegendContext.Provider>
  </FigureInsightContext.Provider></FigureAnnotationContext.Provider>, host);
}
const markdownPlugins = [remarkGfm, remarkCjkFriendly];
type ReplyMarkdownValue = {
  source: string;
  resources: ResourceReference[];
  onOpen: OpenResource;
  unfinished: boolean;
  metric: boolean;
};
const ReplyMarkdownContext = createContext<ReplyMarkdownValue | null>(null);
function MarkdownTable({node, children, ...table}: React.ComponentProps<"table"> & {node?: import("hast").Element}) {
  const rows = (node?.children ?? []).flatMap(section => section.type === "element"
    ? section.children.filter((row): row is import("hast").Element => row.type === "element" && row.tagName === "tr") : []);
  const cellText = (n:import("hast").ElementContent):string => n.type === "text" ? n.value : n.type === "element"
    ? (n.tagName === "img" ? String(n.properties.alt ?? "") : n.children.map(cellText).join("")) : "";
  const values = rows.map(row=>row.children.filter((n):n is import("hast").Element=>n.type==="element" && ["td","th"].includes(n.tagName)).map(cellText));
  const [header,...data] = values;
  const geometry = tableGeometry(header??[],data);
  const aligned = (items:React.ReactNode):React.ReactNode => Children.map(items,child=>{
    if (!isValidElement<{children?:React.ReactNode;align?:string; "data-align"?:string}>(child)) return child;
    if (child.type === "tr") { let column=0; return cloneElement(child,{},Children.map(child.props.children,cell=>{
      if (!isValidElement<{align?:string;"data-align"?:string}>(cell) || !["td","th"].includes(String(cell.type))) return cell;
      return geometry.cells[column++]?.numeric && !cell.props.align ? cloneElement(cell,{"data-align":"right"}) : cell;
    })); }
    if (["thead","tbody","tfoot"].includes(String(child.type))) return cloneElement(child,{},aligned(child.props.children));
    return child;
  });
  return <div className="table-scroll markdown-table" data-content-table="" role="region" aria-label="表格" tabIndex={0}
    style={{"--table-min":`${geometry.min}px`,"--table-ideal":`${geometry.ideal}px`} as React.CSSProperties}>
    <table {...table}>{geometry.ideal>0 && <colgroup>{geometry.cells.map((cell,i)=><col key={i} style={{width:`${cell.ideal/geometry.ideal*100}%`}} />)}</colgroup>}
      {aligned(children)}</table></div>;
}

const components: Components = {
  p: function ReplyParagraph({node: _node, children, ...props}) {
    const metric = useContext(ReplyMarkdownContext)?.metric;
    return <p {...props}>{metric && typeof children === "string" ? <ContentMeasure text={children} /> : children}</p>;
  },
  a: function ReplyLink({ node, href, children, ...link }) {
    const { resources, onOpen, source, unfinished } = useContext(ReplyMarkdownContext)!;
    // GFM 会把还未写完的裸地址当链接。等尾部多一个分隔符或整条回复结束。
    const offset = node?.position?.start.offset;
    if (unfinished && href && offset != null && node?.position?.end.offset === source.length
      && !/^[\[<]/.test(source.slice(offset))) return <span>{children}</span>;
    const resource = findResource(resources, href ?? "");
    const paragraph = href ? parseResourceHref(href)?.paragraph : undefined;
    if (resource && paragraph && resource.kind === "document" && /\.txt$/i.test(resource.name)) {
      return <ResourceChip resource={resource} paragraph={paragraph} onOpen={(ref) => {
        jumpToTextParagraph(ref, paragraph);
        onOpen(ref);
      }} />;
    }
    if (resource && !paragraph) return resource.kind === "image"
      ? <ResourceImage resource={resource} alt={resource.name} onOpen={onOpen} />
      : <ResourceChip resource={resource} onOpen={onOpen} />;
    if (!href || href.startsWith("resource:")) {
      // 未登记的资源不会交给系统浏览器。
      return <span className="resource-missing">{children}</span>;
    }
    return <WebLink {...link} href={href}>{children}</WebLink>;
  },
  img: function ReplyImage({ node: _node, src, alt }) {
    const { resources, onOpen } = useContext(ReplyMarkdownContext)!;
    const resource = !parseResourceHref(src ?? "")?.paragraph ? findResource(resources, src ?? "") : null;
    if (!resource) return <span className="resource-missing">{alt || "外部图片不可显示"}</span>;
    if (resource.kind === "video") return <InlineVideo resource={resource} onOpen={onOpen} />;
    if (resource.kind === "image") return <ResourceImage resource={resource} alt={alt || resource.name} onOpen={onOpen} />;
    return <ResourceChip resource={resource} onOpen={onOpen} />;
  },
  table: MarkdownTable,
};

const ReplyText = memo(function ReplyText({ text, formatted, unfinished = false, resources, onOpen, chapter, presentation }: {
  text: string;
  formatted: boolean;
  chapter?: boolean;
  presentation?: AnswerPresentation;
  unfinished?: boolean;
  resources: ResourceReference[];
  onOpen: OpenResource;
}) {
  // 补全只用于当前尾段的显示，不改正文、资源锚点或历史。截断的链接不产生可操作地址。
  const source = useMemo(() => unfinished
    ? remend(text, { linkMode: "text-only", katex: false })
    : text, [text, unfinished]);
  const typography = textStyleAttributes(presentation);
  const metric = typography["data-text-role"] === "metric";
  const context = useMemo(() => ({ source, onOpen, resources, unfinished, metric }), [source, onOpen, resources, unfinished, metric]);
  return (
    <div className={formatted ? "body markdown" : "body"} data-message-copy-body data-answer-surface="open" data-answer-chapter={chapter || undefined}
      data-answer-text-role={presentation?.role} data-answer-text-tone={presentation?.tone} {...typography}>
      {formatted ? (
        <ReplyMarkdownContext.Provider value={context}>
          <Markdown skipHtml urlTransform={allowUrl} remarkPlugins={markdownPlugins} components={components}>
            {source}
          </Markdown>
        </ReplyMarkdownContext.Provider>
      ) : text}
    </div>
  );
});

function LinkedCharts({parts, year, years, setPeriod, messageId}: {
  parts: ReplyComponent[]; year?: string; years?: number; setPeriod: (view: PeriodView) => void; messageId?: number;
}) {
  const linked = useMemo(() => linkedPeriods(parts), [parts]);
  const focus = usePanelFocus();
  if (!linked) return null;
  const last = Number(linked.years.at(-1));
  const earliest = years ? last - years + 1 : -Infinity;
  const shown = linked.years.filter(value => Number(value) >= earliest);
  const selected = year && shown.includes(year) ? year : shown.at(-1);
  const rangeChoices = [2, 3, 5, 10].filter(n => n < last - Number(linked.years[0]) + 1);
  if (years && !rangeChoices.includes(years)) rangeChoices.push(years);
  rangeChoices.sort((a,b) => a-b);
  const update = (nextYear: string | undefined, nextYears: number | undefined) => {
    if (!nextYear) return;
    setPeriod({year:nextYear, years:nextYears});
    const first = linked.group[0]!;
    if (messageId && focus) focus.publish({message:messageId, block:parts.indexOf(first),
      title:first.title, state:{}, metrics:[], label:`同源数据 · ${nextYear} 年`,
      period:{year:nextYear, ...(nextYears ? {years:nextYears} : {})}});
  };
  const pick = (value: string) => { if (shown.includes(value)) update(value, years); };
  return <section className="reply-linked-period" aria-label="同源数据联动">
    <div className="reply-linked-period-controls">
      <label>查看年份 <Select compact value={selected ?? ""} onChange={event => pick(event.currentTarget.value)}>
        {shown.map(value => <option key={value} value={value}>{value}</option>)}
      </Select></label>
      <label>时间范围 <Select compact value={years ?? 0} onChange={event => {
        const next = Number(event.currentTarget.value) || undefined;
        const nextYear = selected && (!next || Number(selected) >= last - next + 1) ? selected : linked.years.at(-1);
        update(nextYear, next);
      }}>
        <option value={0}>全部年份</option>
        {rangeChoices.map(n => <option key={n} value={n}>最近 {n} 年</option>)}
      </Select></label>
      <span>{years ? `最近 ${years} 年` : "全部年份"} · {shown[0]}{shown.length > 1 ? "–" + shown.at(-1) : ""}</span>
    </div>
    <div className="reply-section-figures" data-figure-layout="reading" data-page-grid ref={pageGrid(linked.group.map(figureMeasure))}>{linked.group.map(part => {
      const chart = part.layout;
      if (chart.type !== "chart") return null;
      const indexes = chart.categories!.flatMap((label, i) => Number(canonicalYear(label)) >= earliest ? [i] : []);
      const cropped: ReplyComponent = !years ? part : {...part, layout:{...chart,
        categories: indexes.map(i => chart.categories![i]!),
        series: chart.series.map(item => ({...item, values: indexes.map(i => Array.isArray(item.values) ? item.values[i] ?? null : null)})),
      }};
      return <section key={parts.indexOf(part)} className="reply-chart-slot" data-chart-slot={part.title}>
        {indexes.length ? <SharedPeriodContext.Provider value={{year:selected,pick}}>
          <Card part={cropped} messageId={messageId} block={parts.indexOf(part)} />
        </SharedPeriodContext.Provider>
        : <div className="reply-chart-placeholder"><span>{part.title}</span><small>此范围无数据</small></div>}
      </section>;
    })}</div>
    <div className="reply-linked-period-readout table-scroll" aria-live="polite">
      <table aria-label="所选年份的数据">
        <thead><tr><th scope="col">指标</th><th scope="col">数值</th></tr></thead>
        <tbody>{linked.group.map(part => {
          if (part.layout.type !== "chart") return null;
          const chart = part.layout;
          const at = chart.categories!.findIndex(label => canonicalYear(label) === selected);
          const values = chart.series[0]?.values;
          const value = at < 0 || !Array.isArray(values) ? null : values[at];
          const unit = chart.series[0]?.unit ?? chart.y?.unit ?? "";
          return <tr key={parts.indexOf(part)}>
            <th scope="row">{part.title}</th><td>{value == null ? "无数据" : `${value.toLocaleString("zh-CN", {maximumFractionDigits:12})}${unit ? " " + unit : ""}`}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

function SharedReportLegend({legend, active, onChange}: {legend: NonNullable<ReturnType<typeof sharedBarLegend>>;
  active?: string; onChange?: (value: string | undefined) => void}) {
  const colors = useChartColors().bars[legend.palette];
  return <div className="reply-shared-legend-wrap">
    {onChange && <label>对照对象 <Select compact value={active ?? ""} onChange={event=>onChange(event.currentTarget.value || undefined)}>
      <option value="">全部对象</option>
      {legend.labels.map(label=><option key={label} value={label}>{label}</option>)}
    </Select></label>}
    <ul className="reply-shared-legend" aria-label="共用图例">{legend.labels.map((label,index)=>
      <li key={label} data-filtered={active !== undefined && active !== label || undefined}>
        <span aria-hidden="true" style={{background:index ? colors.strong : colors.quiet}}/>{label}
      </li>)}</ul>
  </div>;
}

const Content = memo(function Content({ body, parts, messageId, resources = emptyResources, onOpen, assistant, unfinished, mainWorkspace, plan, answerPage, periodView, onPeriod, pending, figureEdits, figureGallery, preserveFormat }: {
  body: string;
  parts: ReplyComponent[];
  assistant: boolean;
  unfinished: boolean;
  mainWorkspace?: boolean;
  pending?: boolean;
  preserveFormat?: boolean;
  figureEdits?: FigureEdits;
  figureGallery?: boolean;
  plan?: string[];
  answerPage?: AnswerPage;
  periodView?: PeriodView;
  onPeriod?: (view: PeriodView) => void;
  messageId?: number;
  resources?: ResourceReference[];
  onOpen: OpenResource;
}) {
  const [objectFilters,setObjectFilters] = useState<ReadonlyMap<string,string>>(new Map());
  const claimedHtml = panelHtmlKeys(parts, resources);
  const unclaimedResources = resources.filter(ref => !claimedHtml.includes(resourceKey(ref)));
  const inlineVisual = !pending && !unfinished ? unclaimedResources.find(({ kind, inline_visual }) => kind === "web" && inline_visual) : undefined;
  const visual = assistant ? inlineVisual ?? (!unfinished ? standaloneWebArtifact(unclaimedResources,body) : undefined) : undefined;
  const initialLinks = [...claimedHtml, ...(visual ? [resourceKey(visual)] : [])];
  const isMedia = useCallback((href:string) => {
    const ref = findResource(resources,href);
    return Boolean(ref && ["image","video"].includes(ref.kind) && !parseResourceHref(href)?.paragraph);
  },[resources]);
  const markdownVisual = useMemo(()=>Boolean(mainWorkspace && assistant && !visual && !preserveFormat && markdownUnits(body,unfinished,isMedia)),[mainWorkspace,assistant,visual,preserveFormat,body,unfinished,isMedia]);
  const seenLinks = new Set(initialLinks);
  const clean = (text: string) => assistant ? uniqueResourceLinks(text, seenLinks) : text;
  // Attachment visibility needs the whole body; keep that scan independent
  // of the single ordered pass that renders each prose interval.
  const content = visual ? uniqueResourceLinks(body, new Set(initialLinks)) : body;
  const markdownResources = useMemo(()=>markdownResourceUrls(content).flatMap(url=>{
    const ref=findResource(resources,url);return ref?[resourceKey(ref)]:[];
  }),[content,resources]);
  const others = assistant && (
    <MessageResources resources={resources} body={content} onOpen={onOpen} featured={visual} claimed={[...panelImageKeys(parts, resources), ...claimedHtml, ...markdownResources]} assistant />
  );
  const renderText = (text: string, index: number, isTail = false, chapter = false, presentation?: AnswerPresentation) => {
    if (!assistant) return [<ReplyText key={`text-${index}`} text={text} formatted={false}
      resources={resources} onOpen={onOpen} />];
    return splitReplyBlocks(text).map((block, partIndex, blocks) => {
      const key = `text-${index}-${partIndex}`;
      if (block.kind === "openui") return null; // 旧展示块不解析、不显示原始协议。
      if (!block.value.trim()) return null;
      const partial = isTail && unfinished && partIndex === blocks.length - 1;
      const units = markdownVisual ? markdownUnits(block.value,partial,isMedia) : undefined;
      if (units) {
        const rows = markdownRows(units);
        const max = !parts.length && !answerPage ? Math.max(0,...rows.filter(row=>row.some(unit=>unit.kind!=="text"))
          .map(row=>row.length===2&&row.every(unit=>Number.isFinite(unit.measure.ideal))
            ? row.reduce((sum,unit)=>sum+unit.measure.ideal,64)
            : row.length===1 ? row[0].measure.max??row[0].measure.ideal : Infinity)) : Infinity;
        return <div key={key} className="reply-markdown-composition" data-markdown-composition=""
          style={Number.isFinite(max)&&max>0?{maxInlineSize:`min(100%, ${max}px)`,marginInline:"auto"}:undefined}>
        {rows.map(row=>{
          const peer = row.length>1 && row.some(unit=>unit.kind!=="text");
          return <section key={row[0].start} className="reply-markdown-region" data-page-region={peer?"group":"flow"}
            data-page-grid={peer||undefined} data-answer-shell={peer?"card":undefined} ref={peer?pageGrid(row.map(unit=>unit.measure)):undefined}
            style={peer&&row.length===2&&row.every(unit=>Number.isFinite(unit.measure.ideal))?{maxInlineSize:`min(100%, ${row.reduce((sum,unit)=>sum+unit.measure.ideal,64)}px)`}:undefined}>
            {row.map(unit=><div key={unit.start} className="reply-markdown-unit" data-content-kind={unit.kind}
              data-answer-shell={!peer && unit.kind!=="text"?"card":undefined}
              style={!peer&&unit.kind!=="text"&&Number.isFinite(unit.measure.max??unit.measure.ideal)?
                {maxInlineSize:`min(100%, ${unit.measure.max??unit.measure.ideal}px)`}:undefined}>
              <ReplyText text={unit.source} formatted chapter={chapter} presentation={unit.kind==="text"?presentation:undefined}
                unfinished={partial && unit.end===block.value.trimEnd().length} resources={resources} onOpen={onOpen}/>
            </div>)}
          </section>;
        })}
      </div>;
      }
      return <ReplyText key={key} text={block.value} formatted chapter={chapter} presentation={presentation}
        unfinished={partial} resources={resources} onOpen={onOpen} />;
    });
  };
  if (!assistant) return <>{renderText(body, 0, true)}</>;
  const edits = mainWorkspace && !visual ? figureEdits : undefined;
  const linked = !unfinished && !visual && onPeriod ? linkedPeriods(parts) : null;
  const linkedBlocks = linked ? new Set(linked.group.map(p=>parts.indexOf(p))) : undefined;
  const composition = composeAnswer({body,parts,plan,pending:Boolean(pending),unfinished,
    edits, linked:linkedBlocks, resourceFocus:Boolean(visual), gallery:figureGallery});
  const destinations = new Map<number, HTMLDivElement>();
  const documentLayout = mainWorkspace && !visual;
  const expanded = documentLayout && !preserveFormat && (composition.wideRail || composition.hasEvidence || markdownVisual);
  const quarters = periodView?.quarters && canFilterQuarters(parts, plan) ? periodView.quarters : undefined;
  const isCompound = (part: ReplyComponent) => ["vstack","grid","row","group"].includes(part.layout.type);
  const cellStyle = (placement: CompositionCell) => ({
    "--composition-column": `${placement.col} / span ${placement.span}`,
    "--composition-row": `${placement.row} / span ${placement.rows}`,
  }) as React.CSSProperties;
  const renderSlot = (slot: AnswerSlot, supplemental = false, primary = false, focused = false, placement?: CompositionCell, viewportRole?: "main" | "support" | "later", editorial = false) => {
    const block = slot.block;
    const part = block === undefined ? null : parts[block];
    const space = part ? reportPlotSpace(part.layout) : "regular";
    const graph = part?.layout;
    const longBarLabels = graph?.type === "chart" && graph.kind === "bar" && graph.horizontal
      && hasLongBarLabels(graph.categories ?? []);
    return <section className="reply-chart-slot" key={slot.key} data-result-block={slot.key}
      data-primary-figure={primary || undefined} data-focus-role={viewportRole} data-spatial-focus={focused || undefined} data-chart-slot={supplemental ? undefined : slot.title}
      data-low-density-plot={editorial && space === "compact" || undefined}
      data-compact-plot={space === "compact" || undefined} data-dense-plot={space === "wide" || undefined}
      data-compound-slot={part && isCompound(part) || undefined} data-long-bar-labels={longBarLabels || undefined}
      data-figure-width={slot.width} data-figure-reordered={slot.moved || undefined}
      data-composition-tight={placement && space === "wide" && placement.span < 7 || undefined}
      style={placement ? cellStyle(placement) : undefined}>
      {block === undefined ? <div className="reply-chart-placeholder">
        <span>{slot.title}</span><small>{pending ? "等待数据" : "未生成"}</small>
      </div> : <div className="reply-figure-mount" ref={el=>{if (el) destinations.set(block,el);}}/>}
    </section>;
  };
  const renderNarration = (note: FigureAnchor["narration"], key?: string, tone?: AnswerPresentation["tone"]) => note && (
    <div key={key} className="reply-card-narration" data-message-copy-body>
      {note.takeaway && <p className="reply-card-takeaway" data-answer-text-tone={tone}><ContentMeasure text={note.takeaway} /></p>}
      {note.note && <p className="reply-card-note">{note.note}</p>}
      {!!note.points?.length && <dl className="reply-card-points">{note.points.map(({title,text},index)=>
        <div className="reply-card-point" key={index}><dt>{title}</dt><dd>{text}</dd></div>)}</dl>}
    </div>);
  const blocks = new Map<number, AnswerSlot>();
  const sharedLegends = new Set<number>();
  const sharedScales = new Map<number, FigureScale>();
  const sharedSelections = new Map<number, string>();
  // A repaired earlier slot changes array offsets, not the identity of
  // already-interactive charts. Distinguish repeated names by occurrence.
  const blockKeys = replyBlockKeys(parts);
  let offset = 0;
  const report = documentLayout ? planReportRegions(body,composition.sections) : undefined;
  const chapterMeasures = new Map<React.ReactNode,Measure>();
  const page = documentLayout && !linked && !preserveFormat ? answerPage : undefined;
  const offsets = [0];
  const presentationAt = new Map<number,AnswerPresentation>();
  if (page) {
    for (const glyph of body) offsets.push(offsets.at(-1)! + glyph.length);
    for (const [ref,presentation] of Object.entries(page.presentation ?? {})) {
      const block = page.blocks[ref];
      if (block && "start" in block && offsets[block.start] !== undefined)
        presentationAt.set(offsets[block.start], presentation);
    }
  }
  const openingPresentation = presentationAt.get(0);
  const sections = documentSections(body,composition.sections,page);
  const ordered = sections.flatMap(({chapter:range,key,start,end,slots,layout,share,narration,planned,gallery,adaptive,supplemental,linked:linkedSection,companion,prose:localProse,context,comparison,focus,placements,skeleton})=>{
    const arranged = mainWorkspace && localProse && localProse.start >= offset ? localProse : undefined;
    const prose = body.slice(offset, Math.max(offset,Math.min(start,arranged?.start ?? start)));
    const previous = offset;
    offset = Math.max(offset,end,arranged?.end ?? end);
    for (const slot of slots) if (slot.block !== undefined) blocks.set(slot.block,slot);
    const comparisonHero = isComparisonPlan(skeleton,placements);
    const editorial = documentLayout && Boolean(placements) && (comparisonHero || skeleton === "focus");
    const region = report?.sections.get(key);
    const splitHero = previous === 0 && editorial &&
       prose.startsWith("<!-- yunyi-report -->") && !/^(?:`{3}|~{3})/m.test(prose)
      ? /(?:^|\n)(## [^\n]{1,64})\s*$/.exec(prose) : null;
    if (range && !slots.length) {
      const text = renderText(clean(prose),previous,false,previous>0,previous === 0 ? openingPresentation : undefined);
      const presentation = presentationAt.get(range.start);
      const card = <section className="reply-analysis-card" key={key} data-answer-shell={presentation?.surface ?? "card"} data-page-chapter>
        {renderText(clean(body.slice(start,end)),start,false,true,presentation)}
      </section>;
      chapterMeasures.set(card,measureUnit("text",end-start));
      return [...text,card];
    }
    const bound = range && range.start >= previous && range.end >= offset ? range : undefined;
    const headingAt = bound ? bound.start-previous : region?.heading ? region.heading.start-previous
      : splitHero ? splitHero.index + Number(splitHero[0].startsWith("\n")) : undefined;
    const presentation = headingAt !== undefined ? presentationAt.get(previous+headingAt) : undefined;
    const text = renderText(clean(prose.slice(0,headingAt)),previous,false,previous>0,
      previous === 0 ? openingPresentation : undefined);
    const chartHeading = headingAt === undefined ? [] : renderText(clean(prose.slice(headingAt)),previous+headingAt,false,true,presentation);
    const arrangedText = arranged ? renderText(clean(body.slice(arranged.start,arranged.end)),arranged.start,false,true) : [];
    const regionText = region?.opening && text.some(Boolean) ? [<div key={`${region.id}:judgment`} className="reply-answer-hero" data-answer-region="judgment">{text}</div>]
      : region?.analysisBefore && text.some(Boolean) ? [<section key={`${region.id}:analysis`} className="reply-editorial-analysis" data-answer-region="analysis" aria-label="分析">{text}</section>] : text;
    const inlineExplanation = companion && slots.length === 1 && text.some(Boolean);
    if (linkedSection && onPeriod) return [...text,<LinkedCharts key={key} parts={parts} {...periodView}
      setPeriod={onPeriod} messageId={messageId}/>];
    if (!slots.length) return [...text,context && <p key={`context-${key}`} className="reply-figure-context" data-message-copy-body>{context}</p>,renderNarration(narration,`note-${key}`)];
    const evidenceRegion = region?.evidence;
    const cells = evidenceRegion?.cells.length ? evidenceRegion.cells : placements;
    if (mainWorkspace && placements && cells) {
      if (comparison) for (const slot of slots) if (slot.block !== undefined) sharedScales.set(slot.block,comparison);
      const viewportRoles = skeleton === "focus" && !slots.some(slot=>slot.width || slot.moved)
        ? focusViewportRoles(placements,slots.map(slot=>slot.title)) : undefined;
      const support = viewportRoles && slots[1];
      const metric = support ? focusEvidenceValue(support.block === undefined ? undefined : parts[support.block]) : undefined;
      const hasHero = previous === 0 && editorial && text.some(Boolean);
      const summary = hasHero && comparisonHero && (comparison ?? comparisonScale(slots,parts)) ? comparisonChanges(slots,parts) : undefined;
      const sections = hasHero ? [<div key={`hero:${key}`} className="reply-answer-hero" data-answer-region={region?.opening ? "judgment" : undefined} data-answer-editorial data-answer-hero data-answer-hero-kpis={Boolean(summary) || undefined}>
        <div className="reply-answer-hero-text">{text}</div>
        {summary && <dl className="reply-answer-kpis" aria-label="首末期累计变化">
          {summary.map(change=>change && <div key={change.label} data-answer-kpi>
            <dt>{change.label}</dt>
            <dd>{new Intl.NumberFormat("zh-CN",{style:"percent", signDisplay:"exceptZero", maximumFractionDigits:1}).format(change.change)}</dd>
            <dd>{change.from} 至 {change.to}</dd>
          </div>)}
        </dl>}
      </div>] : regionText;
      const renderCell = (cell: CompositionCell) => {
        if (cell.item === readingCell) return <aside key={cell.item} data-composition-reading={cell.treatment ?? "open"} style={cellStyle(cell)}>
          {renderNarration(narration,undefined,presentation?.tone)}
          {arrangedText}
          {metric && support && <p className="focus-evidence-value">
            <span>{support.title} · {metric.category}</span><strong>{metric.value}</strong>
          </p>}
          {context && <p className="reply-figure-context" data-message-copy-body>{context}</p>}
        </aside>;
        const slot = slots.find(candidate => candidate.title === cell.item);
        return slot && renderSlot(slot,false,(skeleton === "focus" || skeleton === "overview") && slot === slots[0],false,cell,viewportRoles?.get(slot.title),editorial);
      };
      const legacyMain = !region && cells.find(cell=>cell.item === slots[0]?.title);
      const legacyReading = !region && cells.find(cell=>cell.item === readingCell);
      const localGroups = evidenceRegion?.groups ?? (viewportRoles && legacyMain && legacyReading ? ([
        {role:"primary",cells:cells.filter(cell=>cell === legacyMain || cell === legacyReading)},
        {role:"support",cells:cells.filter(cell=>viewportRoles.get(cell.item) === "support")},
        {role:"later",cells:cells.filter(cell=>viewportRoles.get(cell.item) === "later")},
      ] as const) : undefined);
      if (editorial && localGroups) {
        const span = evidenceRegion?.primarySpan ?? (legacyMain ? legacyMain.span : 7);
        const share = span >= 6 && span <= 8 ? span : 7;
        return [...sections,...chartHeading,
          <div key={key} className="reply-editorial-evidence" data-layout-skeleton="focus" data-viewport-focus=""
            data-answer-region={region ? "evidence" : undefined} data-answer-region-mode={region ? "focus" : undefined}
            role="group" aria-label="分析构图">
            {localGroups.map(({role,cells})=>cells.length > 0 && (role === "primary"
              ? <div key={role} className="reply-section-figures reply-editorial-primary" data-answer-region-group={role}
                  data-answer-primary-card data-answer-surface="card"
                  style={{"--editorial-graph-share": `${share}fr`, "--editorial-note-share": `${12-share}fr`} as React.CSSProperties}>
                  {cells.map(renderCell)}
                </div>
              : <div key={role} className={`reply-section-figures reply-editorial-support${role === "later" ? " reply-editorial-later" : ""}`}
                  data-answer-region-group={role} data-answer-secondary-evidence role="group" aria-label={role === "later" ? "补充趋势" : "辅助证据"}>
                  {cells.map(renderCell)}
                </div>))}
          </div>];
      }
      const mainSlot = slots[0];
      const pairedCompanion = slots.length === 1 && cells.length === 2 && cells[0].row === cells[1].row
        && cells.some(cell=>cell.item === readingCell) && mainSlot.block !== undefined && !mainSlot.width && !mainSlot.moved
        ? figureCompanionMode(parts[mainSlot.block],[narration?.takeaway,narration?.note,...(narration?.points ?? []).map(point=>point.text),
            arranged && body.slice(arranged.start,arranged.end),context].filter(Boolean).join(" "),narration?.points?.length) : undefined;
      return [...sections,...chartHeading,<div key={key} className="reply-section-figures"
        data-figure-companion={pairedCompanion}
        data-answer-region={region ? "evidence" : undefined} data-answer-region-mode={region ? skeleton ?? "placed" : undefined}
        data-answer-secondary-evidence={editorial || undefined} data-answer-surface={documentLayout ? presentation?.surface ?? "card" : undefined}
        data-figure-layout="composition" data-layout-skeleton={skeleton} data-viewport-focus={viewportRoles ? "" : undefined}
        role="group" aria-label="分析构图">
        {cells.map(renderCell)}
      </div>];
    }
    const groups = slots.reduce<{layout: FigureAnchor["layout"]; slots: AnswerSlot[]; edited: boolean}[]>((out,slot)=>{
      const width = slot.width ?? (slot.moved ? "reading" : undefined);
      const value = width ?? (mainWorkspace ? layout : "reading");
      const last = out.at(-1);
      if (!width && last?.layout === value && !last.edited) last.slots.push(slot);
      else out.push({layout:value,slots:[slot],edited:Boolean(width)});
      return out;
    },[]);
    const peer = documentLayout && !supplemental && !gallery && !planned && groups.length === 1 &&
      !groups[0].edited && ["wide","reading","lead","compare","pair"].includes(layout) &&
      (bound || (!answerPage && region?.heading)) && !linkedSection;
    const chapterShell = peer && !inlineExplanation ? presentation?.surface ?? "card" : undefined;
    let hasCommentary = false;
    const rendered = groups.map(({layout:value,slots:group,edited},index)=>{
      const paired = value === "compare" && group.length === 2;
      // Resizing the main block must not pull its two untouched peers out of their row.
      const peerRemainder = value === "overview" && group.length === 2 && slots.length === 3 && group[0] !== slots[0];
      const pair = (value === "pair" || peerRemainder) && group.length === 2;
      const support = value === "support" && group.length === 2;
      const overview = value === "overview" && group.length === 3;
      const canvas = value === "canvas" && group.length === 3;
      const note = (group.length === 1 ? composition.notes.get(group[0].title) : undefined) ?? (index === 0 ? narration : undefined);
      const feature = (value === "lead" && group.length === 1 && Boolean(note || arrangedText.some(Boolean))) || Boolean(inlineExplanation && index === 0);
      const actual = peerRemainder ? "pair" : (value === "compare" && !paired) || (value === "pair" && !pair) || (value === "lead" && !feature)
        || (value === "support" && !support) || (value === "overview" && !overview) || (value === "canvas" && !canvas)
        ? "reading" : value;
      const singleton = group.length === 1 && group[0].block !== undefined ? parts[group[0].block] : undefined;
      const explanation = [note?.takeaway,note?.note,
        ...((note?.points ?? []).map(point=>point.text)),
        arranged ? body.slice(arranged.start,arranged.end) : undefined,
        inlineExplanation ? prose : undefined].filter(Boolean).join(" ");
      const companionMode = documentLayout && feature && !edited
        ? figureCompanionMode(singleton,explanation,note?.points?.length) : undefined;
      if (companionMode === "commentary") hasCommentary = true;
      const diagramPlacement = documentLayout && feature && !edited
        ? diagramNarrationPlacement(singleton,explanation,note?.points?.length) : undefined;
      const shared = paired && group.every(slot=>slot.block !== undefined && reportPlotSpace(parts[slot.block].layout) !== "wide")
        ? sharedBarLegend(group,parts) : undefined;
      const filterKey = shared && !unfinished && group.every(slot => {
        const part = parts[slot.block!];
        return !part.state.length && !part.computed.length && !part.period_binding;
      }) ? JSON.stringify([group.map(slot=>slot.title), shared.labels]) : undefined;
      const active = filterKey ? objectFilters.get(filterKey) : undefined;
      if (shared) for (const slot of group) {
        sharedLegends.add(slot.block!);
        if (active) sharedSelections.set(slot.block!,active);
      }
      if (paired && comparison) for (const slot of group) sharedScales.set(slot.block!,comparison);
      const explicitGallery = Boolean(gallery && mainWorkspace && !edited);
      const sizing = explicitGallery ? "grid" : mainWorkspace && !edited ? adaptive : undefined;
      const autoGrid = !edited && group.length > 1 && (sizing === "grid" || planned || value === "wide" || value === "reading");
      const contextIsFootnote = Boolean(chapterShell && index === 0 && context && !shared && !(paired && comparison));
      const contentMaximum = !edited && !feature && !chapterShell && !explicitGallery && singleton ? figureMeasure(singleton).max : undefined;
      return <div key={`${key}:${group[0].key}`} className="reply-section-figures"
        style={contentMaximum?{maxInlineSize:`min(100%,${contentMaximum}px)`}:undefined}
        data-page-grid={autoGrid || undefined}
        ref={autoGrid ? pageGrid(group.map(slot => figureMeasure(slot.block === undefined ? undefined : parts[slot.block])), ".reply-chart-slot") : undefined}
        data-answer-surface={documentLayout ? chapterShell ? "open" : presentation?.surface ?? (feature || group.length > 1 || context ? "light" : "card") : undefined}
        data-answer-region={region ? "evidence" : undefined} data-answer-region-mode={region ? actual : undefined}
        data-adaptive={sizing} data-diagram-narration={diagramPlacement} data-figure-companion={companionMode}
        data-flow-companion-lanes={companionMode === "commentary" ? denseFlowCompanionLanes(singleton) : undefined}
        data-figure-plan={planned || undefined} data-figure-gallery={explicitGallery || undefined} data-chapter-figures={Boolean(chapterShell) || undefined}
        data-figure-layout={feature && actual === "reading" && !edited ? "lead" : actual} data-figure-edited={edited || undefined}
        data-figure-share={support || feature ? share : undefined}
        data-figure-insights={group.some(slot=>slot.insight) || undefined} data-shared-scale={paired && comparison ? "true" : undefined} data-paired={paired || undefined} data-side-by-side={pair || undefined} data-feature={feature || undefined}
        role={group.length > 1 || planned || explicitGallery ? "group" : undefined}
        aria-label={canvas ? "核心证据总览" : planned || explicitGallery ? "图表工作区" : group.length > 1 ? "本节图表" : undefined}>
        {inlineExplanation && index === 0 && <div className="reply-card-narration reply-figure-explanation">{text}</div>}
        {arrangedText.some(Boolean) && index === 0 && <div className="reply-card-narration reply-figure-explanation">{arrangedText}</div>}
        {!contextIsFootnote && ((index === 0 && context) || shared || (paired && comparison)) && <div className="reply-figure-context">
          {index === 0 && context && <p data-message-copy-body>{context}</p>}
          {paired && comparison && <span>统一纵轴刻度</span>}
          {shared && <SharedReportLegend legend={shared} active={active} onChange={filterKey ? (value=>{
            setObjectFilters(previous=>{
              const next = new Map(previous);
              if (value) next.set(filterKey,value); else next.delete(filterKey);
              return next;
            });
          }) : undefined} />}
        </div>}
        {renderNarration(note,undefined,presentation?.tone)}
        {group.map((slot,i)=>renderSlot(slot,supplemental,overview && i === 0,canvas && slot.title === focus))}
        {contextIsFootnote && <div className="reply-figure-context" data-answer-footnote data-message-copy-body>{context}</div>}
      </div>;
    });
    if (peer && !inlineExplanation) {
      const trailing = bound ? renderText(clean(body.slice(offset,bound.end)),offset,false,true) : [];
      if (bound) offset = bound.end;
      const chapter = <section className="reply-chapter" key={key} data-page-chapter data-answer-shell={chapterShell}>
        <div className="reply-chapter-heading">{chartHeading}</div>
        <div className="reply-chapter-content">{rendered}{trailing}</div>
      </section>;
      const measure = groupMeasure(slots.map(slot => figureMeasure(slot.block === undefined ? undefined : parts[slot.block])));
      chapterMeasures.set(chapter, hasCommentary || layout === "compare" || layout === "pair" ? fullRow : measure);
      return [...regionText, chapter];
    }
    const briefing = mainWorkspace && previous === 0 && layout === "canvas" && prose.trim().length <= 360 && text.some(Boolean);
    return [...(inlineExplanation ? [] : briefing ? [<div key="spatial-brief" className="reply-spatial-brief">{text}</div>] : regionText), ...chartHeading, ...(supplemental ? [<section key={key} className="reply-supplement" aria-label="补充图表">
      <h2>补充图表</h2>{rendered}
    </section>] : rendered)];
  });
  // A paragraph that was the streaming tail becomes a section's prose when
  // its figure arrives. Use one keyed sibling list so React retains the
  // already-read DOM rather than moving the same key between nested arrays.
  const rawTail = body.slice(offset);
  const analysis = report?.analysis?.start === offset && Boolean(rawTail.trim());
  const reportDetails = analysis && (rawTail.trim().length >= 180 || /^##\s+\S/m.test(rawTail));
  // A streaming suffix can still add headings or leave a final topic empty.
  // Only promote a finished, unambiguous grouping; charts keep their keys.
  const articlePlan = analysis && !unfinished && !pending ? planAnalysisCards(rawTail) : undefined;
  const renderTailRange = ({start,end}: {start:number; end:number}) =>
    renderText(clean(rawTail.slice(start,end)),offset+start,false,true);
  const renderedTail = !articlePlan ? renderText(clean(rawTail),offset,true,offset>0) : [];
  const articleBody = articlePlan
    ? <>
      {articlePlan.heading && <div className="reply-analysis-heading">{renderTailRange(articlePlan.heading)}</div>}
      <div className="reply-analysis-grid" data-analysis-count={articlePlan.cards.length} data-page-grid
        ref={pageGrid(articlePlan.cards.map(range=>textMeasure(rawTail.slice(range.start,range.end))))}>
        {articlePlan.cards.map(range=><section className="reply-analysis-card" key={range.start}
          data-answer-surface={articlePlan.layout === "cards" ? "card" : undefined}>{renderTailRange(range)}</section>)}
      </div>
    </>
    : renderedTail;
  // Explicit report anchors, focus edits and linked experiences retain their
  // established contract. Unanchored legacy documents may be recomposed.
  const boundDocument=Boolean(page?.document && (edits || figureGallery || /<!-- yunyi-(?:report|figures):?/.test(body) || !page.semantic));
  const activePage = boundDocument ? undefined : page;
  const pageContent = activePage ? (() => {
    const display = arrangeAnswerRegions(activePage, parts, edits, Boolean(pending),
      (start,end) => body.slice(offsets[start], offsets[end]));
    const seen = new Set(initialLinks);
    // Existing manual figure placement remains authoritative. The new graph
    // is a device-neutral input, never a persisted geometry edit.
    const units = !edits && !figureGallery && (activePage.semantic?.source === "model" || activePage.source === "model" || !pending && !unfinished)
      ? semanticUnits(activePage,Boolean(pending)) : undefined;
    const semanticBlocks = units ? {...activePage.blocks,...activePage.semantic?.fragments} : activePage.blocks;
    const figureContent = (part: ReplyComponent, index:number) => {
      const owner = composition.sections.find(section => section.slots[0]?.block === index);
      const note = composition.notes.get(part.title) ?? owner?.narration;
      const description = [note?.takeaway,note?.note,...(note?.points??[]).map(point=>point.title+"\n"+point.text)].filter(Boolean).join("\n");
      const outerFigure = figureMeasure(part);
      // Long time series with compact axis labels need a substantial plotting
      // area, not necessarily the entire screen. Keep the outer region wide
      // but allow its *own* explanation alongside when both readable widths fit.
      const node=part.layout;
      const compactAxisTrend = outerFigure===fullRow && node.type==="chart" &&
        (node.kind==="line" || node.kind==="area") && !node.horizontal &&
        (node.categories?.length??0)<=96 && (node.categories??[]).every(label=>Array.from(label).length<=9) &&
        node.series.length<=2;
      const figure = compactAxisTrend ? {min:650,ideal:840,height:470} : outerFigure;
      const narration = description ? textMeasure(description) : undefined;
      const canPair = Boolean(narration && figure!==fullRow && figureCompanionMode(part,description,note?.points?.length)==="commentary");
      const combined = outerFigure===fullRow ? fullRow : narration ? (canPair ? companionMeasure(figure,narration) : stackMeasure([figure,narration])) : figure;
      const measure = owner?.context ? stackMeasure([textMeasure(owner.context),combined]) : combined;
      return {owner,note,figure,narration,canPair,measure};
    };
    const shown = (ref: string, kind: AnswerPage["regions"][number]["kind"]) => {
      const block = semanticBlocks[ref];
      if (!block) return pending ? <div className="reply-page-reserved" key={ref} data-page-block={ref} aria-hidden="true"/> : null;
      if ("start" in block) {
        if (block.start >= block.end || offsets[block.end] === undefined) return null;
        const value = cleanPageText(body.slice(offsets[block.start], offsets[block.end]), seen);
        if (!block.ready && pending) return <div key={ref} className="reply-page-continued" data-page-block={ref}>
          {renderText(value, offsets[block.start], true, true)}
        </div>;
        const presentation = activePage.presentation?.[ref];
        const surface = kind === "cards" ? presentation?.surface ?? "card" : kind === "flow" ? presentation?.surface : undefined;
        return <div key={ref} className="reply-page-text" data-page-block={ref} data-answer-shell={surface}>
          {renderText(value, offsets[block.start], !block.ready || unfinished, true,presentation)}
        </div>;
      }
      const part = parts[block.index];
      if (!part) return null;
      const slot = blocks.get(block.index) ?? { block: block.index, key: blockKeys[block.index], title: part.title };
      blocks.set(block.index, slot);
      const {owner,note,figure,narration,canPair,measure} = figureContent(part,block.index);
      const wide = reportPlotSpace(part.layout) === "wide";
      const denseLabels = part.layout.type === "chart" && part.layout.horizontal &&
        hasLongBarLabels(part.layout.categories ?? []);
      return <div key={ref} className="reply-page-figure" data-page-block={ref}
        data-answer-shell={kind === "flow" || kind === "cards" ? "card" : undefined}
        data-page-dense={wide || denseLabels || figureMeasure(part).min > 880 || undefined}
        style={kind==="flow" && measure.max && !slot.width ? {maxInlineSize:`min(100%,${measure.max}px)`}:undefined}>
        {owner?.context && <div className="reply-figure-context" data-message-copy-body>{owner.context}</div>}
        {canPair && narration ? <div className="reply-page-figure-pair" ref={mainGrid([figure,narration],7)}>
          {renderSlot(slot)}{renderNarration(note)}
        </div> : <>{renderSlot(slot)}{renderNarration(note)}</>}
      </div>;
    };
    const measureRef = (ref:string, kind:AnswerPage["regions"][number]["kind"]):Measure => {
      const block=semanticBlocks[ref];
      if (!block) return pending ? measureUnit(ref.startsWith("v")?"regular":"text") : fullRow;
      if ("index" in block) return parts[block.index] ? figureContent(parts[block.index],block.index).measure : fullRow;
      if (!block.ready) return fullRow;
      const value=body.slice(offsets[block.start],offsets[block.end]);
      const nested=markdownVisual ? markdownUnits(value,false,isMedia) : undefined;
      if(nested?.some(unit=>unit.kind!=="text")) return stackMeasure(nested.map(unit=>unit.measure));
      const m=textMeasure(value);
      return kind==="main"?{...m,max:680}:m;
    };
    if (units) {
      const measured=units.map(unit=>{
        const children=unit.items.map(ref=>measureRef(ref,"group"));
        let measure=children.length===1?children[0]:stackMeasure(children);
        const visualIndex=unit.items.findIndex(ref=>semanticBlocks[ref] && "index" in semanticBlocks[ref]);
        const share=visualIndex===0?7:5;
        const pair=unit.role==="content" && children.length===2 && visualIndex>=0 &&
          unit.items.filter(ref=>semanticBlocks[ref] && "index" in semanticBlocks[ref]).length===1 &&
          Boolean(balancedMainWidths(children,1440,16,share));
        // A semantic unit may own a heading and a figure, or a figure and
        // its explanation. Size the entire unit, not just its first leaf.
        if (children.length>1 && measure!==fullRow) {
          const maxes=children.map(m=>m.max);
          if(maxes.some(m=>m!==undefined)) measure={...measure,max:Math.max(...children.map(m=>m.max??m.ideal))+32};
        }
        if (pair && measure!==fullRow) {
          const stacked=measure;
          const ideal=children.reduce((sum,m)=>sum+m.ideal,16);
          const heightAt=(width:number)=>{
            const widths=balancedMainWidths(children,width,16,share);
            return widths?Math.max(...children.map((m,i)=>measuredHeight(m,widths[i]))):measuredHeight(stacked,width);
          };
          measure={...stacked,ideal,max:Math.max(ideal,children.reduce((sum,m)=>sum+(m.max??m.ideal),16)),height:heightAt(ideal),heightAt};
        }
        return {unit,measure,children,pair,share};
      });
      return [<section key="semantic-page" className="reply-semantic-page" data-semantic-page={activePage.semantic!.source} data-page-grid
        ref={semanticGrid(measured,activePage.semantic!.relations)}>
        {measured.map(({unit,children,pair,share})=>{
          const style=unit.items.map(ref=>activePage.presentation?.[ref]?.surface).find(Boolean);
          const surface=unit.role==="content"?style??"card":style==="light"?style:undefined;
          const content=unit.items.map(ref=>shown(ref,unit.role==="content"?"group":"flow"));
          return <section key={unit.id} className="reply-semantic-unit" data-semantic-unit={unit.id}
            data-semantic-role={unit.role} data-semantic-importance={unit.importance} data-answer-shell={surface}
            data-semantic-pair={pair||undefined} ref={pair?mainGrid(children,share,false,"--semantic-first","--semantic-second"):undefined}>
            {content}
          </section>;
        })}
      </section>];
    }
    return display.map(region => {
      if (region.kind === "flow" && region.items.length === 1 && region.items[0] === "t0") {
        const block = activePage.blocks.t0;
        if (block && "start" in block && (!openingPresentation?.surface || openingPresentation.surface === "open")) return renderText(
          cleanPageText(body.slice(offsets[block.start], offsets[block.end]), seen), 0, unfinished, false,openingPresentation);
      }
      const peers = region.kind === "cards" || region.kind === "group";
      const measures = region.items.map(ref=>measureRef(ref,region.kind));
      const sharedShell = region.kind === "main" || region.kind === "group"
        ? region.items.map(ref=>activePage.presentation?.[ref]?.surface).find(Boolean) ?? "card" : undefined;
      return <section className="reply-page-region" data-page-grid={peers || undefined} data-answer-shell={sharedShell}
        ref={peers ? pageGrid(measures) : region.kind==="main" ? mainGrid(measures,region.share??6,region.tall) : undefined} key={region.items[0]} data-page-region={region.kind}
        data-page-region-source={region.source} data-page-tall={region.tall || undefined}
        data-page-edited-reading={region.reading || undefined}
        style={{"--answer-main": `${region.share ?? 6}fr`, "--answer-support": `${12 - (region.share ?? 6)}fr`, "--answer-main-rows": Math.max(1,region.items.length-1)} as React.CSSProperties}>
        {region.items.map(ref=>shown(ref,region.kind))}
      </section>;
    }).flat();
  })() : undefined;
  const unified = <>
    {quarters && <p className="reply-chart-range" role="status">图表显示最近 {quarters} 季；正文保留原分析。</p>}
    {[
      ...(pageContent ?? [...arrangeChapters(ordered,chapterMeasures),
      ...(analysis ? [<section key={`analysis:${offset}`} className="reply-editorial-analysis" data-answer-region="analysis"
        data-answer-analysis={reportDetails || undefined} data-analysis-layout={articlePlan?.layout}
        data-answer-surface={reportDetails && articlePlan?.layout !== "cards" ? "card" : undefined}
        aria-label="详细分析">{articleBody}</section>] : renderedTail)]),
      ...parts.map((part,index)=>blocks.has(index) ? <MovableFigure key={blockKeys[index]} block={index} messageId={messageId}
        part={quarters && plan?.includes(part.title) ? cropChartQuarters(part,quarters) : part} unfinished={unfinished} destinations={destinations} insight={blocks.get(index)?.insight} annotation={blocks.get(index)?.annotation} sharedLegend={sharedLegends.has(index)} scale={sharedScales.get(index)} selectedSeries={sharedSelections.get(index)}/> : null),
    ]}
  </>;
  const prose = content.trim();
  const summary = visual && !parts.length && prose.length <= 90 &&
    /^[\p{L}\p{N}。，、！？；：,.!?;:·（）()“”‘’ \-]+$/u.test(prose) ? prose : undefined;
  const notes = !summary && (prose || parts.length > 0)
    ? <Disclosure className="visual-notes" label={<>查看说明</>}>{unified}</Disclosure> : undefined;
  return <PanelMediaContext.Provider value={{resources,onOpen,pending: Boolean(pending || unfinished)}}><div className="reply-result" data-answer-page={page?.source} data-page-document={boundDocument || undefined} data-answer-page-reason={page?.reason} data-answer-composition={composition.hasEvidence || markdownVisual ? "evidence" : "reading"} data-answer-region-plan={Boolean(report?.sections.size) || undefined} data-answer-document={documentLayout || undefined} data-card-rail={expanded || Boolean(activePage) || undefined} data-spatial-page={expanded && composition.sections.some(section=>(section.layout==="canvas" || section.layout==="composition")) || undefined}>
    {visual ? (inlineVisual
      ? <VisualReply key={resourceKey(visual)} resource={visual} onOpen={onOpen} summary={summary} notes={notes}/>
      : <WebArtifactCard key={resourceKey(visual)} resource={visual} onOpen={onOpen} summary={summary} notes={notes}/>) : unified}
    {others}
  </div></PanelMediaContext.Provider>;
});

type Props = {
  message: ChatMessage;
  stream: ReplyStream;
  onGrow: () => void;
  visible: boolean;
  mainWorkspace?: boolean;
  questionText?: string;
  periodView?: PeriodView;
  onPeriod?: (view: PeriodView) => void;
  resources?: ResourceReference[];
  onOpen: OpenResource;
};

const noSubscription = () => () => {};

const webReasonLabels = {
  dns: "域名解析失败",
  timeout: "读取超时",
  denied: "站点拒绝访问",
  "rate-limited": "站点限制访问频率",
  "unsupported-content": "网页没有可读取的正文",
  deferred: "本轮未继续读取",
  other: "未完成读取",
} as const;

type SourceRetry = {status: "loading" | "error" | "read" | keyof WebEvidence["reasons"];
  url?: string; title?: string; excerpt?: string};

function SourceRetryRow({messageId,index,target}: {messageId: number; index: number; target: string}) {
  const [result,setResult] = useState<SourceRetry>();
  let source: URL;
  try { source = new URL(target); } catch { return null; }
  const pending = result?.status === "loading";
  const recovered = result?.status === "read";
  return <li className="web-evidence-retry">
    <span title={target}>{source.hostname}{source.pathname === "/" ? "" : source.pathname}</span>
    {!recovered && <Button type="button" variant="quiet" disabled={pending ||
      result?.status === "denied" || result?.status === "unsupported-content" || result?.status === "rate-limited"}
      onClick={()=>{
        setResult({status:"loading"});
        void call<SourceRetry>("chat.retry_web_source", {id:messageId, index}).then(setResult,()=>setResult({status:"error"}));
      }}>{pending ? "正在重读…" : "重读此来源"}</Button>}
    {result && !pending && <div role="status">
      {recovered ? <>
        <p>{result.url ? <WebLink href={result.url}>{result.title}</WebLink> : result.title} · 补读成功，原回答和图表未改动</p>
        {result.excerpt && <p>{result.excerpt}</p>}
      </> : (webReasonLabels[result.status as keyof typeof webReasonLabels] ?? "这次未能读取，请稍后再试")}
    </div>}
  </li>;
}

export function WebEvidenceStatus({ evidence, messageId, recheck }: {evidence?: WebEvidence; messageId?: number; recheck?: string[]}) {
  if (!evidence || evidence.unavailable < 1) return null;
  const label = evidence.verified === 0
    ? `未核实到来源，${evidence.unavailable} 个网页未读到`
    : `核实 ${evidence.verified} 个来源，另 ${evidence.unavailable} 个网页未读到`;
  return (
    <Disclosure className="web-evidence-status" label={label} triggerLabel={label}>
      <ul className="web-evidence-reasons" aria-label="未读到的原因">
        {Object.entries(webReasonLabels).map(([reason, label]) => {
          const count = evidence.reasons[reason as keyof typeof webReasonLabels];
          return count ? <li key={reason}>{label}：{count} 个</li> : null;
        })}
      </ul>
      {messageId && recheck?.length ? <ul className="web-evidence-reasons" aria-label="可单独重读的来源">
        {recheck.map((target,index) =>
          <SourceRetryRow key={`${messageId}:${target}`} messageId={messageId} index={index} target={target}/>)}
      </ul> : null}
    </Disclosure>
  );
}

export const MessageContent = memo(function MessageContent({
  message,
  stream,
  onGrow,
  visible,
  mainWorkspace,
  questionText,
  periodView,
  onPeriod,
  resources,
  onOpen,
}: Props) {
  const pending = message.status === "生成中";
  const question = message.reply_to;
  const snapshot = useSyncExternalStore(
    useCallback((notify: () => void) => pending && question != null
      ? stream.subscribe(question, notify) : noSubscription(), [pending, question, stream]),
    useCallback(
      () => (pending && question != null ? stream.read(question) : null),
      [pending, question, stream],
    ),
  );
  const parts = snapshot?.components ?? message.detail.components ?? emptyParts;
  const shownResources = snapshot?.resources ?? resources;
  const plan = mainWorkspace ? snapshot?.visual_plan ?? message.detail.visual_plan : undefined;
  const assistant = message.role === "云仪";
  const webEvidence = assistant && !pending ? message.detail.web_evidence : undefined;
  const rawBody = snapshot?.body ?? message.body;
  const answerPage = mainWorkspace ? snapshot?.answer_page ?? message.detail.answer_page : undefined;
  // Preserve the plain-text caveat for copies and non-interactive history. In
  // this view the status itself carries that meaning; component offsets stay intact.
  const body = webEvidence?.unavailable && !parts.length && !answerPage
    ? rawBody.replace(/^部分网页未读到可核对的正文；仅已读取的来源可作为证据。\n\n/, "")
    : rawBody;
  useLayoutEffect(() => {
    if (visible && pending) onGrow();
  }, [visible, pending, body, parts, plan, answerPage, shownResources, onGrow]);
  return (
    <>
      <Content
        body={body}
        parts={parts}
        plan={plan}
        answerPage={answerPage}
        figureEdits={message.detail.figure_layout_edits}
        figureGallery={message.detail.figure_gallery}
        mainWorkspace={mainWorkspace}
        preserveFormat={preserveAnswerFormat(questionText)}
        periodView={periodView}
        onPeriod={mainWorkspace ? onPeriod : undefined}
        assistant={assistant}
        pending={pending}
        unfinished={pending || message.status === "回答中断" || message.status === "已停止"}
        messageId={message.id > 0 ? message.id : undefined}
        resources={shownResources}
        onOpen={onOpen}
      />
      <WebEvidenceStatus evidence={webEvidence} messageId={message.id > 0 ? message.id : undefined} recheck={message.detail.web_recheck} />
    </>
  );
});

export function replyHasContent(value?: {body?:string; components?:ReplyComponent[]; resources?:ResourceReference[]} | null) {
  return Boolean(value && (value.body?.replace(/^<!-- yunyi-report -->/, "").trim()
    || (!value.body?.startsWith("<!-- yunyi-report -->") && value.components?.length) || value.resources?.length));
}

// Recompute the outer layout only at the first usable frame, not on every token.
export function useReplyReady(stream:ReplyStream, question?:number, includePlan = false) {
  return useSyncExternalStore(
    useCallback((notify:()=>void)=> question === undefined ? noSubscription() : stream.subscribe(question,notify),[stream,question]),
    useCallback(()=> question !== undefined && (replyHasContent(stream.read(question))
      || includePlan && Boolean(stream.read(question)?.visual_plan?.length)),[stream,question,includePlan]),
  );
}
