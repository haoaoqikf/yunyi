import type { FigureLayoutEdits, ReplyComponent } from "./client";
import { figureAnchors, inferFigureAnchors, sectionEnd, type FigureAnchor } from "./openui/figureAnchors";

export type AnswerSlot = { key: string; title: string; block?: number; width?: "reading" | "wide"; moved?: boolean };
export type AnswerSection = {
  key: string; start: number; end: number; slots: AnswerSlot[];
  layout: FigureAnchor["layout"]; narration?: FigureAnchor["narration"];
  planned?: boolean; gallery?: boolean; supplemental?: boolean; linked?: boolean; companion?: boolean;
};
type Inputs = {
  body: string; parts: ReplyComponent[]; plan?: string[]; pending: boolean; unfinished: boolean;
  gallery?: boolean; edits?: FigureLayoutEdits; linked?: Set<number>; resourceFocus?: boolean;
};

/** Normalize all current reply evidence into one ordered document. Storage
 * offsets are Unicode scalars; renderer slices use UTF-16. Title references
 * only resolve uniquely to an already validated part or a declared slot. */
export function composeAnswer({body, parts, plan, pending, unfinished, gallery, edits, linked, resourceFocus}: Inputs) {
  const linkedNames = new Set(parts.flatMap((part,block)=>linked?.has(block) ? [part.title] : []));
  const available = parts.flatMap((part, block)=>linked?.has(block) ? [] : [{part, block}]);
  const byTitle = new Map<string, number>();
  for (const {part,block} of available) byTitle.set(part.title, byTitle.has(part.title) ? -1 : block);
  const known = (title: string) => (byTitle.get(title) ?? -1) >= 0;
  const namedSlot = (title: string): AnswerSlot => {
    const block = byTitle.get(title);
    return {title, block, key: `slot:${title}`};
  };
  const directSlot = ({part,block}: typeof available[number]): AnswerSlot => ({block, title:part.title, key:`block:${block}`});
  const declared = !resourceFocus && body.includes("<!-- yunyi-figures:") ? figureAnchors(body) : [];
  const report = !resourceFocus && body.startsWith("<!-- yunyi-report -->");
  // Build the scalar→UTF-16 mapping once, only for items with explicit positions.
  const positions = [0];
  if (available.some(({part})=>part.after !== undefined)) {
    let offset = 0;
    for (const char of body) { offset += char.length; positions.push(offset); }
  }
  const boundedOffset = (part: ReplyComponent) => part.after === undefined ? body.length
    : positions[Math.min(positions.length-1, Math.max(0,Math.floor(part.after)))] ?? body.length;
  const preciseInline = available.some(({part}) => boundedOffset(part) < body.length);
  const inferred = available.some(({part})=>part.layout.type==="chart") && !declared.length && !resourceFocus && !unfinished && !preciseInline && !linked
    ? inferFigureAnchors(body, available.flatMap(({part}) => part.layout.type === "chart"
      && byTitle.get(part.title) !== -1 && (!plan?.length || plan.includes(part.title))
      ? [{title:part.title,labels:[part.title,part.layout.y?.label ?? ""]}] : []))
    : [];
  const anchors = declared.length ? declared : inferred;
  const authored = report || !!anchors.length;
  const occupied = new Set<number>(), usedTitles = new Set<string>();
  const notes = new Map<string, FigureAnchor["narration"]>();
  const sections: AnswerSection[] = [];
  if (linked?.size) {
    const anchor = declared.find(item=>item.titles.some(title=>linkedNames.has(title)));
    const position = anchor?.start ?? body.length;
    sections.push({key:"linked-period",start:position,end:position,slots:[],layout:"reading",linked:true});
  }
  for (const anchor of anchors) {
    const slots = anchor.titles.filter(title => {
      if (linkedNames.has(title) || usedTitles.has(title) || byTitle.get(title) === -1
          || !(known(title) || pending || plan?.includes(title))) return false;
      usedTitles.add(title);
      return true;
    }).map(namedSlot);
    for (const slot of slots) if (slot.block !== undefined) occupied.add(slot.block);
    if (anchor.titles.length === 1 && anchor.narration) notes.set(anchor.titles[0],anchor.narration);
    sections.push({key:`anchor:${anchor.start}`, start:anchor.start,end:anchor.end, slots,layout:anchor.layout,
      narration:anchor.titles.length === 1 ? undefined : anchor.narration});
  }
  if (!authored && !preciseInline && !resourceFocus && plan?.length) {
    const slots = [...new Set(plan)].filter(title=>!linkedNames.has(title) && byTitle.get(title) !== -1)
      .map(namedSlot);
    for (const slot of slots) if (slot.block !== undefined) occupied.add(slot.block);
    if (slots.length) sections.push({key:"plan",start:body.length,end:body.length,slots,layout:"reading",planned:true,gallery:Boolean(gallery)});
  }
  for (const entry of available) {
    if (occupied.has(entry.block) || (pending && authored)) continue;
    const offset = boundedOffset(entry.part);
    const supplemental = authored && (report || !!declared.length);
    const key = supplemental ? "supplemental" : `position:${offset}`;
    let section = sections.find(value=>value.key===key);
    if (!section) {
      const position = supplemental ? body.length : offset;
      section = {key,start:position,end:position,slots:[],layout:"reading",supplemental,
        gallery:Boolean(gallery && !resourceFocus && !preciseInline && !authored)};
      sections.push(section);
    }
    section.slots.push(directSlot(entry));
  }
  // A short preface explicitly attached to one chart is its explanation,
  // not an unrelated message above it. Longer prose stays a document block.
  if (!authored && !resourceFocus && !linked?.size && !plan?.length && available.length === 1
      && available[0].part.layout.type === "chart" && available[0].part.after !== undefined && sections.length === 1) {
    const section = sections[0];
    const explanation = body.slice(0,section.start).trim();
    section.companion = Boolean(explanation && Array.from(explanation).length <= 240
      && !/\n\s*\n|^\s*(?:#{1,6}\s|[|>]|[-*]\s|```|~~~)/m.test(explanation));
  }
  for (const {figure,anchor} of edits?.after ?? []) {
    if (!known(figure) || figure === anchor) continue;
    const from = sections.find(s=>s.slots.some(slot=>slot.title===figure && slot.block===byTitle.get(figure)));
    if (!from) continue;
    let to = known(anchor) ? sections.find(s=>s.slots.some(slot=>slot.title===anchor && slot.block===byTitle.get(anchor))) : undefined;
    if (!to) {
      const end = sectionEnd(body,anchor);
      if (end === undefined) continue;
      to = [...sections].reverse().find(s=>s.end <= end && anchors.some(a=>a.heading===anchor && a.start===s.start));
      if (!to) {
        to={key:`section-end:${end}`,start:end,end,slots:[],layout:"reading"};
        sections.push(to);
      }
    }
    const source = from.slots.findIndex(slot=>slot.title===figure && slot.block===byTitle.get(figure));
    const [slot] = from.slots.splice(source,1);
    slot.moved = true;
    const index = to.slots.findIndex(s=>s.title===anchor);
    if (index < 0) to.slots.push(slot);
    else to.slots.splice(index+1,0,slot);
  }
  for (const {slots} of sections) for (const slot of slots) {
    if (known(slot.title) && slot.block === byTitle.get(slot.title)) slot.width = edits?.widths?.[slot.title];
  }
  sections.sort((a,b)=>a.start-b.start || a.end-b.end);
  const wideRail = sections.some(({layout,slots}) =>
    (layout === "wide" && slots.length > 0)
    || ((layout === "compare" || layout === "pair") && slots.length === 2)
    || (layout === "lead" && slots.length === 1 && notes.has(slots[0].title)));
  return {sections,notes,wideRail};
}
