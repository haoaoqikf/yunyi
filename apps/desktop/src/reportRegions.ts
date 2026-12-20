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
