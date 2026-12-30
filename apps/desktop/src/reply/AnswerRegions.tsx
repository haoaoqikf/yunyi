import type { AnswerPage, AnswerPresentation, FigureLayoutEdits as FigureEdits } from "../contracts/conversation";
import type { ReplyComponent } from "../contracts/panel";
import { fullRow, textMeasure, stackMeasure, companionMeasure, pageGrid, mainGrid } from "../pageLayout";
import { markdownUnits } from "../markdownLayout";
import { arrangeAnswerRegions } from "../answerPage";
import { ContentMeasure } from "../design-system/components/ContentMeasure";
import { uniqueResourceLinks } from "../Resources";
import { hasLongBarLabels } from "../design-system/charts/horizontalBarLabels";
import { reportPlotSpace, type FigureAnchor } from "../openui/figureAnchors";
import { figureCompanionMode, type composeAnswer, type AnswerSlot } from "../answerComposition";
import { figureMeasure } from "./figureMeasure";

export const renderNarration = (note: FigureAnchor["narration"], key?: string, tone?: AnswerPresentation["tone"]) => note && (
  <div key={key} className="reply-card-narration" data-message-copy-body>
    {note.takeaway && <p className="reply-card-takeaway" data-answer-text-tone={tone}><ContentMeasure text={note.takeaway} /></p>}
    {note.note && <p className="reply-card-note">{note.note}</p>}
    {!!note.points?.length && <dl className="reply-card-points">{note.points.map(({title,text},index)=>
      <div className="reply-card-point" key={index}><dt>{title}</dt><dd>{text}</dd></div>)}</dl>}
  </div>);

export function renderAnswerRegions({
  activePage, parts, edits, pending, unfinished, body, offsets, initialLinks, composition,
  markdownVisual, isMedia, openingPresentation, renderText, renderSlot, slotFor,
}: {
  activePage: AnswerPage;
  parts: ReplyComponent[];
  edits?: FigureEdits;
  pending?: boolean;
  unfinished: boolean;
  body: string;
  offsets: number[];
  initialLinks: string[];
  composition: ReturnType<typeof composeAnswer>;
  markdownVisual: boolean;
  isMedia: (href: string) => boolean;
  openingPresentation?: AnswerPresentation;
  renderText: (value: string, start: number, tail: boolean, chapter: boolean, presentation?: AnswerPresentation) => React.ReactNode[];
  renderSlot: (slot: AnswerSlot) => React.ReactNode;
  slotFor: (index: number) => AnswerSlot;
}) {
  const display = arrangeAnswerRegions(activePage, parts, edits, Boolean(pending),
    (start,end) => body.slice(offsets[start], offsets[end]));
  const seen = new Set(initialLinks);
  const measureFigure = (part: ReplyComponent, index: number) => {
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
    return {owner,note,figure,narration,canPair,measure,outerFigure};
  };
  // 测量和展示同一图形时复用结果，仅在本次渲染内缓存。
  const measurements = new Map<number, ReturnType<typeof measureFigure>>();
  const figureContent = (index: number) => {
    const cached = measurements.get(index);
    if (cached) return cached;
    const result = measureFigure(parts[index], index);
    measurements.set(index, result);
    return result;
  };
  const shown = (ref: string, kind: AnswerPage["regions"][number]["kind"]) => {
    const block = activePage.blocks[ref];
    if (!block) return pending ? <div className="reply-page-reserved" key={ref} data-page-block={ref} aria-hidden="true"/> : null;
    if ("start" in block) {
      if (block.start >= block.end || offsets[block.end] === undefined) return null;
      const value = uniqueResourceLinks(body.slice(offsets[block.start], offsets[block.end]), seen);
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
    const slot = slotFor(block.index);
    const {owner,note,figure,narration,canPair,measure,outerFigure} = figureContent(block.index);
    const wide = reportPlotSpace(part.layout) === "wide";
    const denseLabels = part.layout.type === "chart" && part.layout.horizontal &&
      hasLongBarLabels(part.layout.categories ?? []);
    return <div key={ref} className="reply-page-figure" data-page-block={ref}
      data-answer-shell={kind === "flow" || kind === "cards" ? "card" : undefined}
      data-page-dense={wide || denseLabels || outerFigure.min > 880 || undefined}
      style={kind==="flow" && measure.max && !slot.width ? {maxInlineSize:`min(100%,${measure.max}px)`}:undefined}>
      {owner?.context && <div className="reply-figure-context" data-message-copy-body>{owner.context}</div>}
      {canPair && narration ? <div className="reply-page-figure-pair" ref={mainGrid([figure,narration],7)}>
        {renderSlot(slot)}{renderNarration(note)}
      </div> : <>{renderSlot(slot)}{renderNarration(note)}</>}
    </div>;
  };
  return display.map(region => {
    if (region.kind === "flow" && region.items.length === 1 && region.items[0] === "t0") {
      const block = activePage.blocks.t0;
      if (block && "start" in block && (!openingPresentation?.surface || openingPresentation.surface === "open")) return renderText(
        uniqueResourceLinks(body.slice(offsets[block.start], offsets[block.end]), seen), 0, unfinished, false,openingPresentation);
    }
    const peers = region.kind === "cards" || region.kind === "group";
    const measures = region.items.map(ref => {
      const block = activePage.blocks[ref];
      if (!block) return fullRow;
      if ("index" in block) return parts[block.index] ? figureContent(block.index).measure : fullRow;
      if (!block.ready) return fullRow;
      const units = markdownVisual ? markdownUnits(body.slice(offsets[block.start],offsets[block.end]),false,isMedia) : undefined;
      if (!units) {
        const measure=textMeasure(body.slice(offsets[block.start],offsets[block.end]));
        return region.kind==="main" ? {...measure,max:680} : measure;
      }
      const evidence = units.filter(unit=>unit.kind!=="text").map(unit=>unit.measure);
      // A nested text+evidence section is a complete cognitive unit. Do
      // not give it the fixed narrow prose width merely because it is Markdown.
      return evidence.length ? stackMeasure(units.map(u=>u.measure)) : textMeasure(body.slice(offsets[block.start],offsets[block.end]));
    });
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
}
