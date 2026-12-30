import type { FigureLayoutEdits } from "./contracts/conversation";
import type { ReplyComponent } from "./contracts/panel";
import { readingCell } from "./openui/compositionPlacement";
import { figureAnchors, inferFigureAnchors, hasPanelComposition, isEvidence, reportPlotSpace, sectionEnd, type FigureAnchor, type FigureAnnotation } from "./openui/figureAnchors";

export type AnswerSlot = { key: string; title: string; block?: number; width?: "reading" | "wide"; moved?: boolean; insight?: string; annotation?: FigureAnnotation };
export type FigureScale = { min: number; max: number; interval: number };
export type AnswerSection = {
  key: string; start: number; end: number; slots: AnswerSlot[];
  layout: FigureAnchor["layout"]; share?: FigureAnchor["share"]; narration?: FigureAnchor["narration"];
  planned?: boolean; gallery?: boolean; supplemental?: boolean; linked?: boolean; companion?: boolean;
  adaptive?: "single" | "wide" | "grid";
  prose?: {start: number; end: number};
  context?: string;
  comparison?: FigureScale;
  focus?: string;
  placements?: FigureAnchor["placements"];
  skeleton?: FigureAnchor["skeleton"];
};
/** An annotation may only address an existing bound node or finite bar. */
export function figureAnnotation(part: ReplyComponent, annotation?: FigureAnnotation): FigureAnnotation | undefined {
  if (!annotation) return;
  const layout = part.layout;
  if ("node" in annotation) {
    if (layout.type === "diagram" && layout.kind === "flow" && layout.direction !== "right" &&
        layout.nodes.filter(item=>item.id === annotation.node).length === 1) return annotation;
    return;
  }
  if (layout.type !== "chart" || layout.kind !== "bar" || layout.horizontal || layout.stack
      || part.state.length || part.computed.length || !layout.categories) return;
  const at = layout.categories.indexOf(annotation.category);
  const series = layout.series.filter(item=>item.label===annotation.series);
  if (at < 0 || at !== layout.categories.lastIndexOf(annotation.category) || series.length !== 1 ||
      !Array.isArray(series[0].values) || typeof series[0].values[at] !== "number" ||
      !Number.isFinite(series[0].values[at])) return;
  return annotation;
}

/** A short caption does not justify a column beside a tall or dense visual. */
export function figureCompanionMode(part: ReplyComponent | undefined, explanation: string, pointCount = 0) {
  const layout = part?.layout;
  if (!layout || !explanation.trim()) return undefined;
  const count = Array.from(explanation.replace(/\s+/gu,"")).length;
  const tall = layout.type === "diagram" && layout.nodes.length >= 4 && layout.direction !== "right";
  const dense = reportPlotSpace(layout) === "wide";
  if (pointCount >= 2) return "commentary";
  if (count <= (tall || dense ? 88 : 42)) return "caption";
  return "commentary";
}

/** Size-bounded vertical flow can still share a row on a large rail. Other
 * dense diagrams continue to need the whole row. */
export function denseFlowCompanionLanes(part?: ReplyComponent) {
  const layout = part?.layout;
  if (layout?.type !== "diagram" || layout.kind !== "flow" || layout.direction === "right" ||
    layout.nodes.length > 10 || layout.edges.length > layout.nodes.length*2) return;
  const lanes = Math.max(layout.flowLanes ?? 1, ...layout.nodes.map(node => (node.lane ?? 0) + 1));
  return lanes <= 3 && reportPlotSpace(layout) === "wide" ? lanes : undefined;
}

/** Give very narrow linear flows a bounded drawing, independent of the
 * commentary policy. Branched and dense plots keep their natural width. */
export function diagramNarrationPlacement(part: ReplyComponent | undefined, explanation: string, pointCount = 0) {
  const layout = part?.layout;
  if (layout?.type !== "diagram" || !explanation.trim() || reportPlotSpace(layout) === "wide") return;
  if (layout.kind !== "flow" || layout.direction === "right" || (layout.flowLanes ?? 1) > 1) return;
  const incoming = new Map<string,number>();
  const outgoing = new Map<string,number>();
  for (const {from,to} of layout.edges) {
    incoming.set(to,(incoming.get(to) ?? 0) + 1);
    outgoing.set(from,(outgoing.get(from) ?? 0) + 1);
  }
  if ([...incoming.values(),...outgoing.values()].some(degree=>degree>1)) return;
  return layout.nodes.length >= 4 && figureCompanionMode(part,explanation,pointCount) === "caption" ? "compact" : "slim";
}

type Inputs = {
  body: string; parts: ReplyComponent[]; plan?: string[]; pending: boolean; unfinished: boolean;
  gallery?: boolean; edits?: FigureLayoutEdits; linked?: Set<number>; resourceFocus?: boolean;
};

/** Only merge legends for the two-series grouped bar path whose swatches
 * are known to match. Category and custom legends stay on their own charts. */
export function sharedBarLegend(slots: AnswerSlot[], parts: ReplyComponent[]) {
  if (slots.length !== 2) return;
  const [first,second] = slots.map(s=>s.block === undefined ? undefined : parts[s.block]?.layout);
  if (first?.type !== "chart" || second?.type !== "chart" || first.kind !== "bar" || second.kind !== "bar" ||
    first.stack || second.stack || first.appearance || second.appearance || first.legend === false || second.legend === false ||
    first.series.length !== 2 || second.series.length !== 2 ||
    (first.palette ?? "purple") !== (second.palette ?? "purple")) return;
  const labels = first.series.map(s=>s.label);
  if (new Set(labels).size !== 2 || !labels.every((label,index)=>label === second.series[index]?.label)) return;
  return {labels,palette:first.palette ?? "purple"};
}

// Move only an existing short paragraph; keep Markdown structure and sources in the flow.
function shortProse(body: string, start: number, end: number) {
  const text = body.slice(start,end).trim();
  return text && text.length <= 240 && !/\n\s*\n|^\s*(?:#{1,6}\s|[|><]|[-*+]\s|\d+[.)]\s|`{3}|~{3}|!\[)|\]\(|https?:\/\//m.test(text);
}

// Only peers at one existing insertion point may share a row. A grid does
// not imply matching axes, a common legend or a primary chart.
function adaptiveWidth(slots: AnswerSlot[], parts: ReplyComponent[]): AnswerSection["adaptive"] {
  if (!slots.length) return;
  for (const {block, width, moved} of slots) {
    if (block === undefined || width || moved) return;
    const part = parts[block];
    if (!part || part.state.length || part.computed.length) return;
    const node = part.layout;
    if (!isEvidence(node)) return;
    if (slots.length === 1) {
      return reportPlotSpace(node) === "wide" ? "wide" : "single";
    }
  }
  return "grid";
}

/** Recognize intentionally contiguous equal peers without asserting shared axis semantics. */
export function isComparisonPlan(skeleton: FigureAnchor["skeleton"], placements: FigureAnchor["placements"]) {
  if (skeleton) return skeleton === "comparison";
  const cells=placements?.filter(cell=>cell.item !== readingCell).sort((a,b)=>a.col-b.col);
  return Boolean(cells?.length === 3 && cells.every((cell,i)=>cell.row===cells[0].row &&
    cell.rows===cells[0].rows && cell.span===cells[0].span &&
    (i===0 || cell.col===cells[i-1].col+cells[i-1].span)));
}

/** A compact document summary derived from the same observations as the plots. */
export function comparisonChanges(slots: AnswerSlot[], parts: ReplyComponent[]) {
  if (slots.length !== 3 || slots.some(slot=>slot.block === undefined || slot.moved || slot.width)) return;
  const changes = slots.map(slot=>{
    const part=parts[slot.block!], node=part?.layout;
    if (node?.type !== "chart" || node.kind !== "line" || part.state.length || part.computed.length || part.period_binding) return;
    const periods=node.categories ?? [], values=node.series[0]?.values;
    const unit=node.y?.unit?.trim() || node.series[0]?.unit?.trim();
    if (!unit || /[%％‰]|百分|百分点/.test(unit) || node.series.length !== 1 ||
        !Array.isArray(values) || values.length !== periods.length || periods.length < 2 ||
        values.some(value=>!Number.isFinite(value))) return;
    const years=periods.map(period=>/^(?:19|20)\d{2}年?$/.test(period) ? Number.parseInt(period,10) : NaN);
    if (years.some((year,i)=>!Number.isFinite(year) || (i>0 && year<=years[i-1]))) return;
    const start=values[0], end=values.at(-1);
    if (typeof start !== "number" || start <= 0 || typeof end !== "number") return;
    const change=(end-start)/start;
    if (!Number.isFinite(change)) return;
    return {label:slot.title, change, from:periods[0], to:periods.at(-1)!};
  });
  if (changes.every(row=>row && row.from===changes[0]?.from && row.to===changes[0]?.to)) return changes;
}

/** Direct visual comparison is safe only for verified, static, like-for-like axes. */
export function comparisonScale(slots: AnswerSlot[], parts: ReplyComponent[]): FigureScale | undefined {
  if (slots.length < 2 || slots.length > 3 || slots.some(s=>s.block === undefined || s.width || s.moved)) return;
  const group = slots.map(s=>parts[s.block!]);
  if (group.some(p=>!p || p.state.length || p.computed.length || p.period_binding)) return;
  const plots = group.map(p=>p.layout).filter(p=>p.type === "chart");
  if (plots.length !== group.length) return;
  const a = plots[0];
  if (!["bar","line"].includes(a.kind) || !a.categories?.length ||
    plots.some(p=>p.kind !== a.kind || p.stack || p.horizontal || reportPlotSpace(p) === "wide" ||
      a.categories!.length !== p.categories?.length || a.x.label !== p.x.label ||
      (a.x.unit ?? "") !== (p.x.unit ?? "") || a.categories!.some((label,i)=>label !== p.categories?.[i]))) return;
  const unit = (p: typeof a) => p.y?.unit?.trim() || p.series[0]?.unit?.trim();
  const u = unit(a);
  // An axis display label often includes the entity name. The authored relation
  // supplies the semantic assertion; the renderer validates units and periods.
  if (!u || plots.some(p=>unit(p) !== u)) return;
  let lo = a.kind === "bar" ? 0 : Infinity, hi = a.kind === "bar" ? 0 : -Infinity;
  for (const p of plots) {
    let observed = false;
    for (const series of p.series) {
      if ((series.unit?.trim() && series.unit.trim() !== u) || series.points ||
        !Array.isArray(series.values) || series.values.length !== p.categories?.length) return;
      for (const value of series.values) {
        if (typeof value !== "number" || !Number.isFinite(value)) continue;
        observed = true;
        lo = Math.min(lo, value); hi = Math.max(hi, value);
      }
    }
    if (!observed) return;
  }
  if (lo === hi) {
    const pad = lo === 0 ? 1 : Math.abs(lo) * .1;
    if (a.kind === "line" || hi < 0) lo -= pad;
    hi += pad;
  }
  const raw = (hi - lo) / 4;
  if (!Number.isFinite(raw) || raw <= 0) return;
  const scale = 10 ** Math.floor(Math.log10(raw));
  const multiple = [1,2,5,10].find(n=>n * scale >= raw);
  if (multiple === undefined) return;
  const interval = multiple * scale;
  const min = Math.floor(lo / interval) * interval;
  const max = Math.ceil(hi / interval) * interval;
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return;
  const stable = (n: number) => Number(n.toPrecision(12));
  const bounds = {min:stable(min),max:stable(max),interval:stable(interval)};
  return bounds.min <= lo && bounds.max >= hi && bounds.max > bounds.min ? bounds
    : {min,max,interval};
}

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
  const references = (positionedOnly = false) => available.flatMap(({part}) =>
    isEvidence(part.layout) && known(part.title) && (!positionedOnly || part.after !== undefined)
        && (!plan?.length || plan.includes(part.title))
      ? [{title:part.title,labels:[part.title,part.layout.type === "chart" ? part.layout.y?.label ?? "" : ""]}]
      : []);
  const inferred = !declared.length && !resourceFocus && !unfinished && !preciseInline && !linked
    ? inferFigureAnchors(body, references()) : [];
  // Explicit offsets still win. Use a uniquely named owning chapter only to
  // move its short explanation into the same unit; the figure stays in place.
  const positioned = preciseInline && !resourceFocus && !unfinished && !linked && !declared.length
    ? inferFigureAnchors(body,references(true))
      .flatMap(anchor=> {
        const offsets = anchor.titles.map(title=>boundedOffset(parts[byTitle.get(title)!]));
        return offsets.every(offset=>offset===offsets[0] && offset >= anchor.proseStart! && offset <= anchor.end)
          ? [{...anchor,start:offsets[0],end:offsets[0]}] : [];
      })
    : [];
  const anchors = declared.length ? declared : preciseInline ? positioned : inferred;
  const authored = report || !!anchors.length;
  // Same-offset charts establish only a delivery order, not peer semantics.
  // A substantial narrative without trustworthy placements must not become
  // an implicit full-width gallery just because three charts arrived together.
  const narrative = !gallery && !resourceFocus && !preciseInline && !linked?.size &&
    available.filter(({part}) => part.layout.type === "chart").length >= 2 &&
    (body.length >= 360 || /(?:^|\n) {0,3}#{1,6}[ \t]+.{1,120}\n[\s\S]*\n {0,3}#{1,6}[ \t]+/.test(body));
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
    for (const slot of slots) if (slot.block !== undefined) {
      occupied.add(slot.block);
      if (["chart","diagram"].includes(parts[slot.block].layout.type)) slot.insight = anchor.insights?.get(slot.title);
      slot.annotation = figureAnnotation(parts[slot.block],anchor.annotations?.get(slot.title));
    }
    if (slots.length === 1 && anchor.titles.length === 1 && anchor.layout !== "composition" && anchor.narration) notes.set(anchor.titles[0],anchor.narration);
    sections.push({key:`anchor:${anchor.start}`, start:anchor.start,end:anchor.end, slots,layout:anchor.layout,share:anchor.share,
      narration:anchor.titles.length === 1 && anchor.layout !== "composition" ? undefined : anchor.narration, context:anchor.context, placements:anchor.placements, skeleton:anchor.skeleton, prose:anchor.evidenceProse});
  }
  if (!authored && !narrative && !preciseInline && !resourceFocus && plan?.length) {
    const slots = [...new Set(plan)].filter(title=>!linkedNames.has(title) && byTitle.get(title) !== -1)
      .map(namedSlot);
    for (const slot of slots) if (slot.block !== undefined) occupied.add(slot.block);
    if (slots.length) sections.push({key:"plan",start:body.length,end:body.length,slots,layout:"reading",planned:true,gallery:Boolean(gallery)});
  }
  for (const entry of available) {
    if (occupied.has(entry.block) || (pending && authored)) continue;
    const offset = boundedOffset(entry.part);
    const supplemental = (narrative && offset === body.length && entry.part.layout.type === "chart")
      || (authored && (report || !!declared.length) && (!preciseInline || !!declared.length));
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
  const contextual = anchors.filter(anchor=>anchor.heading && sections.some(
    section=>section.key === `anchor:${anchor.start}` && section.slots.some(slot=>slot.block !== undefined)));
  if (!pending && !unfinished && !resourceFocus && !linked?.size && !gallery) {
    for (const section of sections) {
      const anchor = contextual.find(item=>section.key === `anchor:${item.start}`);
      const explicit = anchor?.relation === "explain";
      if (!(anchor?.auto || explicit) || anchor.proseStart === undefined || anchor.narration ||
        section.slots.length !== 1 || section.slots.some(({block,title,insight})=>
          block === undefined || !!insight || !isEvidence(parts[block].layout) || edits?.widths?.[title] ||
          edits?.after?.some(edit=>edit.figure === title || edit.anchor === title || edit.anchor === anchor.heading))) continue;
      if (sections.some(other=>other !== section && other.start >= anchor.proseStart! && other.start <= anchor.start)) continue;
      // One unambiguous figure can borrow its short prose. Multiple unlabeled
      // peers retain their recorded section and order; matching dates alone
      // do not turn them into a comparison.
      let prose: AnswerSection["prose"];
      if (shortProse(body,anchor.proseStart,anchor.start)) {
        prose = {start:anchor.proseStart,end:anchor.start};
      } else if (!body.slice(anchor.proseStart,anchor.start).trim()) {
        // A generated marker may immediately follow the heading, followed by
        // the explanation. Take only the first safe paragraph, before any section.
        const next = body.slice(anchor.end).match(/^\s*([^\n][\s\S]*?)(?=\n[ \t]*\n|\n(?= {0,3}#|<!--)|$)/);
        if (next && shortProse(body,anchor.end,anchor.end+next[0].length)) {
          const end = anchor.end+next[0].length;
          if (!sections.some(other=>other !== section && other.start >= anchor.end && other.start < end)) {
            prose = {start:anchor.end,end};
          }
        }
      }
      if (!prose) continue;
      section.prose = prose;
      section.layout = "lead";
    }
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
  const declarations = new Map(declared.map(anchor=>[`anchor:${anchor.start}`, anchor]));
  for (const section of sections) {
    if (section.layout === "composition" && section.placements &&
      section.placements.filter(cell=>cell.item!==readingCell).length === section.slots.length &&
      !section.slots.some(slot=>slot.moved || slot.width==="reading")) {
      if (section.skeleton==="comparison") section.comparison = comparisonScale(section.slots,parts);
      const widened = section.slots.filter(slot=>slot.width==="wide");
      if (widened.length <= 1) {
        const target = widened[0] && section.placements.find(cell=>cell.item===widened[0].title);
        if (target) {
          // The explicit "放大" command takes one row for the chosen visual.
          // Keep all peers' authored relative geometry and chart identity.
          section.placements = [
            {...target,col:1,span:12,row:1,rows:1},
            ...section.placements.filter(cell=>cell!==target).map(cell=>({...cell,row:cell.row+1})),
          ];
        }
        continue;
      }
    }
    if (section.layout === "composition") { section.layout = "reading"; section.placements = undefined; section.skeleton = undefined; section.prose = undefined; }
    if (section.layout === "canvas" && section.slots.some(slot => slot.title === edits?.focus)) section.focus = edits?.focus;
    const declaration = declarations.get(section.key);
    if (declaration?.relation !== "compare") continue;
    // Reserve the original slots during streaming; only a complete, compatible pair
    // can acquire shared scale and equal columns. A user's edits remain authoritative.
    section.comparison = comparisonScale(section.slots, parts);
    if (!section.comparison) section.layout = "reading";
  }
  sections.sort((a,b)=>a.start-b.start || a.end-b.end);
  const wideRail = available.some(({part}) => hasPanelComposition(part.layout)) || sections.some(({layout,slots,prose,skeleton}) =>
    ((layout === "wide" || (layout === "composition" && skeleton !== "reading")) && slots.length > 0)
    || ((layout === "compare" || layout === "pair" || layout === "support") && slots.length === 2)
    || ((layout === "overview" || layout === "canvas") && slots.length === 3)
    || (layout === "lead" && slots.length === 1 && (notes.has(slots[0].title) || Boolean(prose))));
  // Inferred Markdown headings locate figures but do not specify a layout.
  // Leave authored reports and their supplementary figures on their own rail.
  if (!pending && !unfinished && !gallery && !linked?.size && !resourceFocus && !declared.length && !wideRail) {
    for (const section of sections) if (!section.supplemental) section.adaptive = adaptiveWidth(section.slots,parts);
  }
  return {sections,notes,wideRail,hasEvidence:available.some(({part})=>isEvidence(part.layout)) || Boolean(linked?.size)};
}
