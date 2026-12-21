import type { AnswerSection } from "./answerComposition";
import { readingCell, type CompositionCell } from "./openui/compositionPlacement";
import { focusViewportRoles } from "./openui/focusViewport";

type Range = {start: number; end: number};
type RegionRole = "primary" | "support" | "later";
type EvidenceGroup = {role: RegionRole; cells: CompositionCell[]};
type SectionRegion = {
  id: string;
  heading?: Range;
  opening?: Range;
  analysisBefore?: Range;
  evidence: {cells: CompositionCell[]; groups?: EvidenceGroup[]; primarySpan?: number};
};

/** Heading levels carry grouping intent. Do not split ordered reasoning,
 * code or Markdown whose reference definitions may be used across sections. */
export function planAnalysisCards(tail: string) {
  if (/^ {0,3}\[[^\n]+\]:/m.test(tail)) return;
  const headings: {level:number; start:number; bodyStart:number}[] = [];
  let fence = "", offset = 0;
  for (const line of tail.split("\n")) {
    const end = offset + line.length + 1;
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (delimiter) {
      if (!fence) fence = delimiter[1];
      else if (fence[0] === delimiter[1][0] && fence.length <= delimiter[1].length && !delimiter[2].trim()) fence = "";
    } else if (!fence) {
      const heading = /^ {0,3}(#{1,6})[ \t]+\S/.exec(line);
      if (heading) headings.push({level:heading[1].length,start:offset,bodyStart:end});
    }
    offset = end;
  }
  if (fence || !headings.length) return;
  const first = headings[0];
  // Live answers commonly add a short scope note before their peer topics.
  // Keep that note once, above the cards. A long or multi-part preamble still
  // reads as a continuous document.
  const intro = tail.slice(0,first.start).trim();
  if (intro && (Array.from(intro).length > 140 || /\n[ \t]*\n/.test(intro)
      || /(?:^|\n) {0,3}(?:> |[-*+] |\d+[.)] |\||`{3,}|~{3,})/.test(intro))) return;
  if (first.level !== 2 || headings.some(heading=>heading.level < 2 || heading.level > 4)) return;
  const top = headings.filter(heading=>heading.level === 2);
  const shared = top.length === 1 && headings[1]?.level === 3 &&
    !tail.slice(first.bodyStart,headings[1].start).trim();
  const items = shared ? headings.filter(heading=>heading.level === 3) : top;
  if (items.length < 2 || items.length > 16) return;
  const ranges = items.map(({start,bodyStart},index)=>({start,bodyStart,end:items[index+1]?.start ?? tail.length}));
  if (ranges.some(({bodyStart,end}) =>
    !tail.slice(bodyStart,end).replace(/^ {0,3}#{3,4}[ \t]+.*$/gm,"").trim())) return;
  return {layout:shared ? "shared" : "cards", heading:shared ? {start:intro ? 0 : first.start,end:items[0].start} : intro ? {start:0,end:first.start} : undefined,
    cards:ranges.map(({start,end})=>({start,end}))};
}

/** Compile the same response's report summary, section anchors and evidence
 * references; neither figure readiness nor window size is part of the plan.
 * A local branch contains groups then existing cells (two levels, no nesting
 * of arbitrary input). CSS fits those groups without rewriting the plan. */
export function planReportRegions(body: string, sections: readonly AnswerSection[]) {
  const result = new Map<string, SectionRegion>();
  const report = body.startsWith("<!-- yunyi-report -->");
  if (!report && !body.includes("<!-- yunyi-figures:")) return {sections:result};
  let cursor = 0;
  let declared = false;
  for (const section of sections) {
    const {key,start,end,slots,placements,skeleton} = section;
    const boundary = Math.max(cursor, Math.min(start, section.prose?.start ?? start));
    const next = Math.max(cursor, end, section.prose?.end ?? end);
    const explicit = body.slice(start,end).trimStart().startsWith("<!-- yunyi-figures:");
    const boundExplanation = explicit && slots.length === 1 && (section.layout === "lead" || Boolean(section.narration));
    if (key.startsWith("anchor:") && slots.length && explicit && (report || boundExplanation)) {
      const prefix = body.slice(cursor,boundary);
      const lastHeading = !/^(?:`{3}|~{3})/m.test(prefix) &&
        /(?:^|\n)(## [^\n]{1,64})\s*$/.exec(prefix);
      const headingStart = lastHeading ? cursor + lastHeading.index + Number(lastHeading[0].startsWith("\n")) : boundary;
      const before = {start:cursor,end:headingStart};
      const content = body.slice(before.start,before.end).replace("<!-- yunyi-report -->","").trim();
      const heading = headingStart < boundary ? {start:headingStart,end:boundary} : undefined;
      const focus = !slots.some(slot=>slot.width || slot.moved) && placements && skeleton === "focus"
        ? focusViewportRoles(placements,slots.map(slot=>slot.title)) : undefined;
      const main = focus && placements?.find(cell=>cell.item === slots[0]?.title);
      // Group adjacent authored references only. In particular a bespoke
      // DOM order such as main → support → note must not change Tab order.
      let groups: EvidenceGroup[] | undefined;
      if (focus && main && placements) {
        const out: EvidenceGroup[] = [];
        for (const cell of placements) {
          const role = cell.item === readingCell || focus.get(cell.item) === "main" ? "primary" : focus.get(cell.item);
          if (!role || role === "main") continue;
          const last = out.at(-1);
          if (last?.role === role) last.cells.push(cell);
          else out.push({role,cells:[cell]});
        }
        if (out[0]?.role === "primary" && out[0].cells.length === 2 &&
          new Set(out.map(group=>group.role)).size === out.length) groups = out;
      }
      result.set(key,{
        id: `report:${key}`, heading,
        opening: !declared && cursor === 0 && content ? before : undefined,
        analysisBefore: declared && content ? before : undefined,
        evidence: {cells:placements ?? [],groups,primarySpan:groups && main ? main.span : undefined},
      });
      declared = true;
    }
    cursor = next;
  }
  const analysis = declared ? {start:cursor,end:body.length} : undefined;
  return {sections:result,analysis};
}
