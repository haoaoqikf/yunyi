import type { AnswerPage, AnswerRegion, FigureLayoutEdits } from "./contracts/conversation";
import type { ReplyComponent } from "./contracts/panel";
import type { AnswerSection } from "./answerComposition";

type DisplayRegion = AnswerRegion & {reading?: boolean};
export function arrangeAnswerRegions(page: AnswerPage, parts: readonly ReplyComponent[], edits?: FigureLayoutEdits, pending=false, sectionText?: (start: number, end: number) => string): DisplayRegion[] {
  const seen = new Set<string>();
  const regions: DisplayRegion[] = page.regions.flatMap(region => {
    const items = region.items.filter(ref => {
      if (seen.has(ref) || !pending && !(ref in page.blocks)) return false;
      seen.add(ref);
      return true;
    });
    if (!items.length) return [];
    return [{...region, items, kind: items.length === 1 && region.kind !== "cards" ? "flow" as const : region.kind}];
  });
  if (!edits) return regions;
  const figure = (title: string) => Object.entries(page.blocks)
    .filter(([,b])=>"index" in b && parts[b.index]?.title === title);
  const resolve = (title: string) => {
    const found = figure(title);
    return found.length === 1 ? found[0][0] : undefined;
  };
  const resolveAnchor = (name: string) => {
    const chart = resolve(name);
    if (chart || !sectionText) return chart;
    const headings = Object.entries(page.blocks).filter(([, block]) => {
      if (!("start" in block)) return false;
      const heading = sectionText(block.start, block.end).match(/^ {0,3}#{1,6}[ \t]+([^\n\r]+)/)?.[1].trim();
      return heading === name;
    });
    return headings.length === 1 ? headings[0][0] : undefined;
  };
  const find = (ref: string) => regions.findIndex(r=>r.items.includes(ref));
  const take = (ref: string) => {
    const at = find(ref);
    if (at < 0) return at;
    const rest = regions[at].items.filter(item=>item !== ref);
    if (rest.length) regions[at] = {...regions[at],items:rest,kind:rest.length===1?"flow":regions[at].kind};
    else regions.splice(at,1);
    return at;
  };
  for (const {figure: target, anchor} of edits.after ?? []) {
    const a = resolve(target), b = resolveAnchor(anchor);
    if (!a || !b || a === b || find(a) < 0 || find(b) < 0) continue;
    take(a);
    const at = find(b);
    const current = regions[at];
    const index = current.items.indexOf(b) + 1;
    if (current.kind === "cards" || current.kind === "group") current.items = [...current.items.slice(0,index),a,...current.items.slice(index)];
    else if (index === current.items.length) regions.splice(at+1,0,{kind:"flow",source:current.source,items:[a]});
    else regions.splice(at,1,{...current,kind:"flow",items:current.items.slice(0,index)},
      {kind:"flow",source:current.source,items:[a]}, {...current,kind:"flow",items:current.items.slice(index)});
  }
  for (const [title, size] of Object.entries(edits.widths ?? {})) {
    const ref = resolve(title);
    if (!ref) continue;
    const at = find(ref);
    if (at < 0) continue;
    const current = regions[at], index = current.items.indexOf(ref);
    const wrap = (items: string[]): DisplayRegion[] => items.length ? [{...current,items,
      kind: items.length > 1 && (current.kind === "cards" || current.kind === "group") ? current.kind : "flow"}] : [];
    regions.splice(at,1,...wrap(current.items.slice(0,index)),
      {kind:"flow",source:current.source,items:[ref],reading:size === "reading"},
      ...wrap(current.items.slice(index+1)));
  }
  if (edits.focus) {
    const ref = resolve(edits.focus);
    if (ref && take(ref) >= 0) {
      const at = regions[0]?.items[0] === "t0" ? 1 : 0;
      regions.splice(at,0,{kind:"flow",source:"model",items:[ref]});
    }
  }
  return regions;
}


type Chapter = {start: number; end: number};
type DocumentSection = AnswerSection & {chapter?: Chapter};

/** Map validated Python text offsets to JS once. Only wrap unambiguous owners.
 * A chapter spanning several insertion points must retain its original flow. */
export function documentSections(body: string, sections: AnswerSection[], page?: AnswerPage): DocumentSection[] {
  if (!page?.document) return sections;
  const positions = [0];
  for (const glyph of body) positions.push(positions[positions.length-1] + glyph.length);
  const result: DocumentSection[] = sections.slice();
  const independent = page.regions.filter(r => r.kind === "chapter");
  const ranges = independent.flatMap<Chapter & {owner?: AnswerSection}>(({items:[heading,...figures]}) => {
    const text = page.blocks[heading];
    if (!text || !("start" in text) || !text.ready || text.end >= positions.length) return [];
    const start = positions[text.start], end = positions[text.end];
    const matches = sections.filter(section => section.start > start && section.start <= end && !section.supplemental);
    if (!matches.length && !figures.length && !body.slice(start,end).includes("<!-- yunyi-figures:")) {
      return [{start,end,owner:undefined}];
    }
    if (matches.length !== 1) return [];
    const owner = matches[0];
    if (owner.end > end || owner.placements || owner.linked || owner.planned || owner.gallery ||
      !["wide","reading","lead","compare","pair"].includes(owner.layout) || !owner.slots.length ||
      owner.slots.some(slot => slot.moved || slot.width || slot.block === undefined) ||
      !figures.every(ref => {
        const block = page.blocks[ref];
        return block && "index" in block && owner.slots.some(slot => slot.block === block.index);
      })) return [];
    return [{start,end,owner}];
  });
  // Keep standalone trailing articles on their own reading surface. Interleaved
  // independent text participates in the very same rows as adjacent evidence.
  if (!ranges.some(range => range.owner)) return sections;
  for (const {start,end,owner} of ranges) {
    const chapter = {start,end};
    if (owner) result[result.indexOf(owner)] = {...owner,chapter};
    else result.push({key:"chapter:"+start, start,end,layout:"reading",slots:[],chapter});
  }
  return result.sort((a,b) => a.start-b.start || a.end-b.end);
}
