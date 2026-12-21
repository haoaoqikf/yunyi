import type { AnswerPage, AnswerRegion, FigureLayoutEdits, ReplyComponent } from "./client";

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
