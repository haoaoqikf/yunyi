import type { AnswerPage, AnswerPresentation, FigureLayoutEdits as FigureEdits } from "../contracts/conversation";
import type { ReplyComponent } from "../contracts/panel";
import { fullRow, textMeasure, stackMeasure, companionMeasure, pageGrid, mainGrid, measureUnit, balancedMainWidths, measuredHeight, type Measure } from "../pageLayout";
import { markdownUnits } from "../markdownLayout";
import { arrangeAnswerRegions } from "../answerPage";
import { semanticUnits } from "../ui-engine/semantic";
import { semanticGrid } from "../ui-engine/layout/engine";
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
  activePage, parts, edits, figureGallery, pending, unfinished, body, offsets, initialLinks, composition,
  markdownVisual, isMedia, openingPresentation, renderText, renderSlot, slotFor,
}: {
  activePage: AnswerPage;
  parts: ReplyComponent[];
  edits?: FigureEdits;
  figureGallery?: boolean;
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
  // Existing manual figure placement remains authoritative. The new graph
  // is a device-neutral input, never a persisted geometry edit.
  const units = !edits && !figureGallery && (activePage.semantic?.source === "model" || activePage.source === "model" || !pending && !unfinished)
    ? semanticUnits(activePage,Boolean(pending)) : undefined;
  const semanticBlocks = units ? {...activePage.blocks,...activePage.semantic?.fragments} : activePage.blocks;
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
    const block = semanticBlocks[ref];
    if (!block) return pending ? <div className="reply-page-reserved" key={ref} data-page-block={ref} aria-hidden="true"/> : null;
    if ("start" in block) {
      if (block.start >= block.end || offsets[block.end] === undefined) return null;
      const value = uniqueResourceLinks(body.slice(offsets[block.start], offsets[block.end]), seen);
      // Preserve the opening Markdown title when the page is split into semantic regions.
      const chapter = block.start !== 0 || !/^ {0,3}#[ \t]+/.test(value);
      if (!block.ready && pending) return <div key={ref} className="reply-page-continued" data-page-block={ref}>
        {renderText(value, offsets[block.start], true, chapter)}
      </div>;
      const presentation = activePage.presentation?.[ref];
      const surface = kind === "cards" ? presentation?.surface ?? "card" : kind === "flow" ? presentation?.surface : undefined;
      return <div key={ref} className="reply-page-text" data-page-block={ref} data-answer-shell={surface}>
        {renderText(value, offsets[block.start], !block.ready || unfinished, chapter, presentation)}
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
  const measureRef = (ref:string, kind:AnswerPage["regions"][number]["kind"]):Measure => {
    const block=semanticBlocks[ref];
    if (!block) return pending ? measureUnit(ref.startsWith("v")?"regular":"text") : fullRow;
    if ("index" in block) return parts[block.index] ? figureContent(block.index).measure : fullRow;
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
        uniqueResourceLinks(body.slice(offsets[block.start], offsets[block.end]), seen), 0, unfinished, false,openingPresentation);
    }
    const peers = region.kind === "cards" || region.kind === "group";
    const measures = region.items.map(ref => measureRef(ref, region.kind));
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
