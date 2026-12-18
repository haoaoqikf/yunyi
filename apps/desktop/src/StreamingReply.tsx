import { Disclosure } from "./design-system/components/Disclosure";
import {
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
import { ReplyCard } from "./ReplyCard";
import { Select } from "./design-system/components/FormControls";
import { canFilterQuarters, canonicalYear, cropChartQuarters, linkedPeriods, type PeriodView, SharedPeriodContext } from "./panel/sharedPeriod";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";
import remend from "remend";
import type {
  ChatMessage,
  ReplyComponent,
  ReplySnapshot,
  ResourceReference,
  TimelineData,
  WebEvidence,
} from "./client";
import "./web-evidence.css";
import { allowUrl, findResource, parseResourceHref } from "./resource";
import { InlineVideo, MessageResources, ResourceImage, ResourceChip, VisualReply, uniqueResourceLinks, type OpenResource } from "./Resources";
import { jumpToTextParagraph } from "./viewState";
import { WebLink } from "./webLink";
import { splitReplyBlocks } from "./openui/splitReplyBlocks";
import { figureAnchors, inferFigureAnchors, reportPlotSpace, sectionEnd, type FigureAnchor } from "./openui/figureAnchors";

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
    this.latest.set(snapshot.question, snapshot);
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
      detail: { components: partial?.components },
    };
    return [m, reply];
  });
}

const emptyParts: ReplyComponent[] = [];
const emptyResources: ResourceReference[] = [];
const Card = memo(ReplyCard);

type FigureEdits = import("./client").FigureLayoutEdits;

// Attach an existing subtree at its new location, rather than unmounting the
// chart and resetting zoom or selection when the user adjusts the layout.
function MovableFigure({ part, block, messageId, unfinished, destinations }: {
  part: ReplyComponent; block: number; messageId?: number; unfinished?: boolean;
  destinations: Map<number, HTMLDivElement>;
}) {
  const [host] = useState(() => Object.assign(document.createElement("div"), {className:"reply-figure-mount"}));
  useLayoutEffect(() => {
    const destination = destinations.get(block);
    if (!destination || host.parentElement === destination) return;
    const active = host.contains(document.activeElement) ? document.activeElement : null;
    destination.appendChild(host);
    if (active instanceof HTMLElement) active.focus({preventScroll: true});
  });
  useLayoutEffect(() => () => host.remove(), [host]);
  return createPortal(<Card part={part} messageId={messageId} block={block} inProgress={unfinished} />, host);
}
const markdownPlugins = [remarkGfm, remarkCjkFriendly];
type ReplyMarkdownValue = {
  source: string;
  resources: ResourceReference[];
  onOpen: OpenResource;
  unfinished: boolean;
};
const ReplyMarkdownContext = createContext<ReplyMarkdownValue | null>(null);
const components: Components = {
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
  table: ({ node: _node, ...table }) => <div className="table-scroll"><table {...table} /></div>,
};

const ReplyText = memo(function ReplyText({ text, formatted, unfinished = false, resources, onOpen, chapter }: {
  text: string;
  formatted: boolean;
  chapter?: boolean;
  unfinished?: boolean;
  resources: ResourceReference[];
  onOpen: OpenResource;
}) {
  // 补全只用于当前尾段的显示，不改正文、资源锚点或历史。截断的链接不产生可操作地址。
  const source = useMemo(() => unfinished
    ? remend(text, { linkMode: "text-only", katex: false })
    : text, [text, unfinished]);
  const context = useMemo(() => ({ source, onOpen, resources, unfinished }), [source, onOpen, resources, unfinished]);
  return (
    <div className={formatted ? "body markdown" : "body"} data-message-copy-body data-answer-chapter={chapter || undefined}>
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
  if (!linked) return null;
  const last = Number(linked.years.at(-1));
  const earliest = years ? last - years + 1 : -Infinity;
  const shown = linked.years.filter(value => Number(value) >= earliest);
  const selected = year && shown.includes(year) ? year : shown.at(-1);
  const pick = (value: string) => { if (shown.includes(value)) setPeriod({year:value, years}); };
  return <section className="reply-linked-period" aria-label="同源数据联动">
    <div className="reply-linked-period-controls">
      <label>查看年份 <Select compact value={selected ?? ""} onChange={event => pick(event.currentTarget.value)}>
        {shown.map(value => <option key={value} value={value}>{value}</option>)}
      </Select></label>
      <span>{years ? `最近 ${years} 年` : "全部年份"} · {shown[0]}{shown.length > 1 ? "–" + shown.at(-1) : ""}</span>
    </div>
    <div className={linked.group.length >= 3 ? "reply-visual-workspace" : "reply-chart-stack"}
      aria-label={linked.group.length >= 3 ? "图表工作区" : undefined}
      data-lead-chart={linked.group.length >= 3 || undefined}>{linked.group.map(part => {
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
          const unit = chart.y?.unit ?? "";
          return <tr key={parts.indexOf(part)}>
            <th scope="row">{part.title}</th><td>{value == null ? "无数据" : `${value.toLocaleString("zh-CN", {maximumFractionDigits:12})}${unit ? " " + unit : ""}`}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

function Content({ body, parts, messageId, resources = emptyResources, onOpen, assistant, unfinished, mainWorkspace, plan, periodView, onPeriod, pending, figureEdits, figureGallery }: {
  body: string;
  parts: ReplyComponent[];
  assistant: boolean;
  unfinished: boolean;
  mainWorkspace?: boolean;
  pending?: boolean;
  figureEdits?: FigureEdits;
  figureGallery?: boolean;
  plan?: string[];
  periodView?: PeriodView;
  onPeriod?: (view: PeriodView) => void;
  messageId?: number;
  resources?: ResourceReference[];
  onOpen: OpenResource;
}) {
  const visual = resources.find(({ kind, inline_visual }) => kind === "web" && inline_visual);
  const clean = (text: string) => assistant ? uniqueResourceLinks(text, visual) : text;
  const content = clean(body);
  const others = assistant && (
    <MessageResources resources={resources} body={content} onOpen={onOpen} featured={visual} assistant />
  );
  const renderText = (text: string, index: number, isTail = false, chapter = false) => {
    if (!assistant) return [<ReplyText key={`text-${index}`} text={text} formatted={false}
      resources={resources} onOpen={onOpen} />];
    return splitReplyBlocks(text).map((block, partIndex, blocks) => {
      const key = `text-${index}-${partIndex}`;
      if (block.kind === "openui") return null; // 旧展示块不解析、不显示原始协议。
      return block.value.trim() ? <ReplyText key={key} text={block.value} formatted chapter={chapter}
        unfinished={isTail && unfinished && partIndex === blocks.length - 1} resources={resources} onOpen={onOpen} /> : null;
    });
  };
  const endOffset = Array.from(body).length;
  const inline = parts.some(part => part.after !== undefined && part.after < endOffset);
  const explicit = assistant && !visual && body.includes("<!-- yunyi-figures:") ? figureAnchors(body) : [];
  const independent = parts.filter(part => part.layout.type === "chart" && !part.period_binding);
  const anchors = explicit.length || inline || unfinished || !assistant || visual || independent.length < 3
    ? explicit : inferFigureAnchors(body, independent.flatMap(part =>
      part.layout.type === "chart" && (!mainWorkspace || !plan?.length || plan.includes(part.title))
        ? [{title:part.title, labels:[part.title, part.layout.y?.label ?? ""]}]
        : []));
  const authored = Boolean(anchors.length || assistant && !visual && body.startsWith("<!-- yunyi-report -->"));
  const linked = !authored && !unfinished && assistant && !visual && onPeriod ? linkedPeriods(parts) : null;
  if (linked && onPeriod) return <>
    {renderText(content, 0, true)}
    <LinkedCharts parts={parts} {...periodView} setPeriod={onPeriod} messageId={messageId} />
    {parts.map((part, index) => linked.group.includes(part) ? null : <Card key={index}
      part={part} messageId={messageId} block={index} />)}
    {others}
  </>;
  // Pending standalone chart replies keep the same keyed slots if the
  // third chart promotes this answer, rather than remounting the first two.
  const stackable = parts.length > 0 && parts.every(part => part.layout.type === "chart"
    && (!part.state || !Object.keys(part.state).length) && (part.after === undefined || part.after === endOffset))
    && new Set(parts.map(part => part.title)).size === parts.length;
  if (assistant && !visual && (authored || mainWorkspace && !inline && (plan?.length || stackable))) {
    const promoted = Boolean(plan?.length);
    const titles = promoted ? [...plan!] : parts.map(part => part.title);
    if (!authored && mainWorkspace) for (const {figure, anchor} of figureEdits?.after ?? []) {
      const index = titles.indexOf(figure);
      if (index < 0 || figure === anchor || !titles.includes(anchor)) continue;
      titles.splice(index, 1);
      titles.splice(titles.indexOf(anchor) + 1, 0, figure);
    }
    const isCompound = (part: ReplyComponent) => ["vstack", "grid", "row", "group"].includes(part.layout.type);
    const lead = Boolean(plan && (plan.length >= 3
      || parts.some(part => titles.includes(part.title) && isCompound(part))));
    const quarters = periodView?.quarters && canFilterQuarters(parts, plan) ? periodView.quarters : undefined;
    const exact = new Map<string, number>();
    parts.forEach((part, index) => exact.set(part.title, exact.has(part.title) ? -1 : index));
    const destinations = new Map<number, HTMLDivElement>();
    const destination = (index: number) => <div className="reply-figure-mount" ref={el => {if (el) destinations.set(index, el);}} />;
    const slot = (title: string) => {
      const index = exact.get(title) ?? -1;
      const part = index >= 0 ? parts[index] : null;
      const space = part ? reportPlotSpace(part.layout) : "regular";
      return <section key={title} className="reply-chart-slot" data-chart-slot={title}
        data-compact-plot={space === "compact" || undefined} data-dense-plot={space === "wide" || undefined}
        data-compound-slot={part && isCompound(part) || undefined}
        data-figure-width={!authored && mainWorkspace ? figureEdits?.widths?.[title] : undefined}
        data-figure-reordered={!authored && mainWorkspace && figureEdits?.after?.some(edit=>edit.figure===title) || undefined}>
        {part ? destination(index)
          : <div className="reply-chart-placeholder">
            <span>{title}</span>
            <small>{pending ? "等待数据" : "未生成"}</small>
          </div>}
      </section>;
    };
    if (authored) {
      const placed = new Set<string>();
      const useRail = mainWorkspace && (body.startsWith("<!-- yunyi-report -->")
        || explicit.some(anchor=>anchor.layout !== "reading"));
      const attachedNotes = new Map(anchors.flatMap(anchor => anchor.titles.length === 1 && anchor.narration
        ? [[anchor.titles[0], anchor.narration] as const] : []));
      const targetAnchors: FigureAnchor[] = anchors.map(anchor => ({...anchor, titles:[...anchor.titles]}));
      for (const edit of mainWorkspace ? figureEdits?.after ?? [] : []) {
        if ((exact.get(edit.figure) ?? -1) < 0) continue;
        if (edit.figure === edit.anchor) continue;
        let target = targetAnchors.find(anchor => anchor.titles.includes(edit.anchor));
        if (!target) {
          const end = sectionEnd(body, edit.anchor);
          if (end === undefined) continue;
          target = [...targetAnchors].reverse().find(anchor => anchor.heading === edit.anchor && anchor.end <= end);
          if (!target) {
            target = {start:end, end, titles:[], layout:"reading", heading:edit.anchor};
            targetAnchors.push(target);
          }
        }
        for (const anchor of targetAnchors) anchor.titles = anchor.titles.filter(title => title !== edit.figure);
        const index = target.titles.indexOf(edit.anchor);
        if (index < 0) target.titles.push(edit.figure);
        else target.titles.splice(index + 1, 0, edit.figure);
      }
      targetAnchors.sort((a,b)=>a.start-b.start);
      const layouts = targetAnchors.map(anchor => {
        const names = anchor.titles.filter(title => {
          if (placed.has(title) || exact.get(title) === -1
            || (!pending && !exact.has(title) && !plan?.includes(title))) return false;
          placed.add(title);
          return true;
        });
        return {...anchor, names};
      });
      const extras = pending ? [] : parts.flatMap((part, index) => placed.has(part.title) ? [] : [index]);
      const renderNarration = (note: FigureAnchor["narration"], key?: string) => note && (
        <div key={key} className="reply-card-narration" data-message-copy-body>
          {note.takeaway && <p className="reply-card-takeaway">{note.takeaway}</p>}
          {note.note && <p className="reply-card-note">{note.note}</p>}
        </div>);
      let offset = 0;
      return <div className="reply-report" data-card-rail={useRail || undefined}>
        {quarters && <p className="reply-chart-range" role="status">图表显示最近 {quarters} 季；正文保留原分析。</p>}
        {[...layouts.flatMap(({names, start, end, layout, narration}, section) => {
          const prose = body.slice(offset, start);
          offset = end;
          const groups = names.reduce<{layout: FigureAnchor["layout"]; names: string[]; edited: boolean}[]>((groups, title) => {
            const width = mainWorkspace ? figureEdits?.widths?.[title]
              ?? (figureEdits?.after?.some(edit => edit.figure === title) ? "reading" : undefined) : undefined;
            const actual = width ?? (mainWorkspace ? layout : "reading");
            const last = groups.at(-1);
            if (!width && last?.layout === actual && !last.edited) last.names.push(title);
            else groups.push({layout:actual, names:[title], edited:Boolean(width)});
            return groups;
          }, []);
          // Group narration belongs to the section; a single-figure note follows its stable title.
          const sharedNote = narration && !anchors.some(anchor => anchor.narration === narration && anchor.titles.length === 1)
            ? narration : undefined;
          return [...renderText(clean(prose), section, false, section > 0),
            ...groups.map(({layout: value, names: group, edited}, index) => {
              const paired = value === "compare" && group.length === 2;
              const pair = value === "pair" && group.length === 2;
              const single = group.length === 1 ? attachedNotes.get(group[0]) : undefined;
              const narration = single ?? (index === 0 ? sharedNote : undefined);
              const feature = value === "lead" && group.length === 1 && Boolean(narration);
              return <div key={`figures-${section}-${group[0]}`} className="reply-section-figures"
                data-figure-layout={(value === "compare" && !paired) || (value === "pair" && !pair)
                  || (value === "lead" && !feature) ? "reading" : value}
                data-figure-edited={edited || undefined}
                data-paired={paired || undefined} data-side-by-side={pair || undefined}
                data-feature={feature || undefined}
                role={group.length > 1 ? "group" : undefined} aria-label={group.length > 1 ? "本节图表" : undefined}>
                {renderNarration(narration)}
                {group.map(slot)}
              </div>;
            }), ...(groups.length ? [] : [renderNarration(sharedNote, `note-${section}`)])];
        }), ...(renderText(clean(body.slice(offset)), layouts.length, true, layouts.length > 0))]}
        {extras.length > 0 && <section className="reply-supplement" aria-label="补充图表">
          <h2>补充图表</h2>
          {extras.map(index => <div key={index}>{destination(index)}</div>)}
        </section>}
        {others}
        {parts.map((part, index) => (placed.has(part.title) && exact.get(part.title) === index || extras.includes(index))
          ? <MovableFigure key={index} part={quarters ? cropChartQuarters(part, quarters) : part}
            block={index} messageId={messageId} unfinished={unfinished} destinations={destinations} /> : null)}
      </div>;
    }
    const slots = new Set(titles.filter(title => exact.get(title) !== -1));
    const chartSlots = titles.filter(title => slots.has(title)).map(slot);
    // Related peers may share a surface; independent charts keep their own.
    const peers = titles.slice(1).map(title => parts.find(part => part.title === title)?.layout);
    const axisKey = (node: typeof peers[number]) =>
      node?.type === "chart" && ["bar","line","area"].includes(node.kind)
      && node.categories?.length && !node.horizontal
        ? JSON.stringify([node.x.label, node.x.unit ?? "", node.categories]) : null;
    const key = axisKey(peers[0]);
    const grouped = lead && peers.length >= 2 && key !== null && peers.every(node => axisKey(node) === key);
    return <>
      {renderText(content, 0, true)}
      {quarters && <p className="reply-chart-range" role="status">图表显示最近 {quarters} 季；正文保留原分析。</p>}
      <div className={promoted ? "reply-visual-workspace" : "reply-chart-stack"}
        data-figure-gallery={promoted && (figureGallery || !content.trim()) || undefined}
        aria-label={promoted ? "图表工作区" : undefined} data-lead-chart={lead || undefined}>
        {chartSlots[0]}
        {chartSlots.length > 1 && <div className="reply-chart-tail" data-card-group={grouped || undefined}
          role={grouped ? "group" : undefined} aria-label={grouped ? "同维度对照" : undefined}>
          {chartSlots.slice(1)}
        </div>}
      </div>
      {parts.map((part, index) => slots.has(part.title) ? null : <div key={index}>{destination(index)}</div>)}
      {parts.map((part, index) => <MovableFigure key={`figure-${index}`} block={index} messageId={messageId}
        part={quarters ? cropChartQuarters(part, quarters) : part} unfinished={unfinished} destinations={destinations} />)}
      {others}
    </>;
  }
  let cursor = 0;
  const points = parts.some((part) => part.after !== undefined) ? Array.from(body) : [];
  const mixedDestinations = new Map<number, HTMLDivElement>();
  const mixedTargets = parts.map((_,i) => [i]);
  const edits = assistant && mainWorkspace && !visual ? figureEdits : undefined;
  for (const {figure,anchor} of edits?.after ?? []) {
    const index = parts.findIndex(part=>part.title === figure);
    const at = parts.findIndex(part=>part.title === anchor);
    if (index < 0 || at < 0 || index === at) continue;
    const target = mixedTargets.find(group=>group.includes(at));
    if (!target) continue;
    for (const group of mixedTargets) {
      const old = group.indexOf(index);
      if (old >= 0) group.splice(old,1);
    }
    target.splice(target.indexOf(at)+1,0,index);
  }
  const mixed = parts.flatMap((part, index) => {
    const end = part.after ?? (points.length || Array.from(body).length);
    const text = points.length ? points.slice(cursor, end).join("") : index === 0 ? body : "";
    cursor = Math.max(cursor, end);
    return [
      renderText(clean(text), index),
      mixedTargets[index].map(block => <div className="reply-inline-figure" key={`visual-destination-${block}`}
        data-figure-width={edits?.widths?.[parts[block].title]}
        ref={el=>{if (el) mixedDestinations.set(block,el);}} />),
    ];
  });
  const tail = parts.length === 0 ? content : clean(points.slice(cursor).join(""));
  if (tail.trim()) mixed.push(renderText(tail, parts.length, true));
  const mixedFigures = parts.map((part, index) => <MovableFigure key={`visual-${index}`} part={part} block={index}
    messageId={messageId} unfinished={unfinished} destinations={mixedDestinations} />);

  if (visual && assistant) {
    const href = `resource:${visual.id}/${visual.version}`;
    return (
      <>
        <VisualReply key={href} resource={visual} onOpen={onOpen} />
        {(content.trim() || parts.length > 0) && (
          <Disclosure className="visual-notes" label={<>查看说明</>}>
            {mixed}{mixedFigures}
          </Disclosure>
        )}
        {others}
      </>
    );
  }
  return <>{mixed}{mixedFigures}{others}</>;
}

type Props = {
  message: ChatMessage;
  stream: ReplyStream;
  onGrow: () => void;
  visible: boolean;
  mainWorkspace?: boolean;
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
  other: "未完成读取",
} as const;

export function WebEvidenceStatus({ evidence }: {evidence?: WebEvidence}) {
  if (!evidence || evidence.unavailable < 1) return null;
  const label = `核实 ${evidence.verified} 个来源，另 ${evidence.unavailable} 个网页未读到`;
  return (
    <Disclosure className="web-evidence-status" label={label} triggerLabel={label}>
      <ul className="web-evidence-reasons" aria-label="未读到的原因">
        {Object.entries(webReasonLabels).map(([reason, label]) => {
          const count = evidence.reasons[reason as keyof typeof webReasonLabels];
          return count ? <li key={reason}>{label}：{count} 个</li> : null;
        })}
      </ul>
    </Disclosure>
  );
}

export const MessageContent = memo(function MessageContent({
  message,
  stream,
  onGrow,
  visible,
  mainWorkspace,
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
  // Preserve the plain-text caveat for copies and non-interactive history. In
  // this view the status itself carries that meaning; component offsets stay intact.
  const body = webEvidence?.unavailable && !parts.length
    ? rawBody.replace(/^部分网页未读到可核对的正文；仅已读取的来源可作为证据。\n\n/, "")
    : rawBody;
  useLayoutEffect(() => {
    if (visible && pending) onGrow();
  }, [visible, pending, body, parts, plan, shownResources, onGrow]);
  return (
    <>
      <Content
        body={body}
        parts={parts}
        plan={plan}
        figureEdits={message.detail.figure_layout_edits}
        figureGallery={message.detail.figure_gallery}
        mainWorkspace={mainWorkspace}
        periodView={periodView}
        onPeriod={mainWorkspace ? onPeriod : undefined}
        assistant={assistant}
        pending={pending}
        unfinished={pending || message.status === "回答中断" || message.status === "已停止"}
        messageId={message.id > 0 ? message.id : undefined}
        resources={shownResources}
        onOpen={onOpen}
      />
      <WebEvidenceStatus evidence={webEvidence} />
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
