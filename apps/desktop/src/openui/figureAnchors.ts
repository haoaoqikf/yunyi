import { hasVisualContent, tableGeometry } from "../contentMeasure";
import { compositionPlacements, compositionTree, type CompositionCell } from "./compositionPlacement";

// A placement line only references validated reply charts. It never creates
// content, supplies data, or runs a command. Ignore examples in code fences.
const prefix = "<!-- yunyi-figures:";
const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/;
export type FigureLayout = "reading" | "lead" | "pair" | "compare" | "wide" | "support" | "overview" | "canvas" | "composition";
export type ColumnShare = 6 | 7 | 8;
export type FigureAnnotation = {text:string} & ({node:string} | {series:string;category:string});
export type FigureNarration = { takeaway?: string; note?: string; points?: {title: string; text: string}[] };
const skeletonNames = ["reading","focus","comparison","evidence","overview","radial"] as const;
type LayoutSkeleton = typeof skeletonNames[number];
export type FigureAnchor = {start: number; end: number; titles: string[]; layout: FigureLayout; relation?: "compare" | "explain" | "sequence" | "parallel" | "support" | "overview" | "canvas" | "composition"; heading?: string; share?: ColumnShare; proseStart?: number; auto?: boolean; context?: string; insights?: Map<string,string>; annotations?: Map<string,FigureAnnotation>; narration?: FigureNarration; placements?: CompositionCell[]; skeleton?: LayoutSkeleton; evidenceProse?: {start: number; end: number}};
export function figureAnchors(body: string) {
  const anchors: FigureAnchor[] = [];
  let fence = "", start = 0, heading: string | undefined, proseStart: number | undefined;
  for (const line of body.split("\n")) {
    const end = start + line.length;
    const fenceMatch = line.match(fenceLine);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1];
      else if (fence[0] === fenceMatch[1][0] && fence.length <= fenceMatch[1].length
        && !fenceMatch[2].trim()) fence = "";
    } else if (!fence && anchors.length < 16) {
      const value = line.trim();
      const title = value.match(/^#{1,6}\s+(.+)$/)?.[1]?.trim();
      if (title) { heading = title; proseStart = end + 1; }
      if (value.startsWith(prefix) && value.endsWith("-->") && value.length <= 2048) {
        try {
          const input: unknown = JSON.parse(value.slice(prefix.length, -3));
          const descriptor = input && typeof input === "object" && !Array.isArray(input)
            ? input as {figures?: unknown; layout?: unknown; relation?: unknown; share?: unknown; takeaway?: unknown; note?: unknown; points?: unknown; context?: unknown; insights?: unknown; annotations?: unknown; placements?: unknown; tree?: unknown; skeleton?: unknown; proseLength?: unknown} : undefined;
          const titles = descriptor ? descriptor.figures : input;
          if (Array.isArray(titles) && titles.length >= 1 && titles.length <= 3
            && titles.every((title: unknown) => typeof title === "string" && title.trim()
              && Array.from(title).length <= 80)) {
            const names = [...new Set(titles.map((title: string) => title.trim()))];
            const hint = descriptor?.layout;
            const relation = descriptor?.relation;
            const semantic: FigureLayout | undefined = relation === "sequence" ? "reading"
              : relation === "explain" && names.length === 1 ? "lead"
              : relation === "compare" && names.length === 2 ? "compare"
              : relation === "parallel" && names.length === 2 ? "pair"
              : relation === "support" && names.length === 2 ? "support"
              : relation === "overview" && names.length === 3 ? "overview"
              : relation === "canvas" && names.length === 3 ? "canvas" : undefined;
            let layout: FigureLayout = relation !== undefined ? semantic ?? "reading"
              : hint === "wide" || hint === "compare" || hint === "lead" || hint === "pair" ? hint
              : Array.isArray(input) && names.length === 2 ? "compare" : "reading";
            const share = descriptor?.share;
            const columnShare = (layout === "support" || layout === "lead") && (share === 6 || share === 7 || share === 8)
              ? share : undefined;
            const bounded = (text: unknown, limit: number) => typeof text === "string"
              && text.trim() && Array.from(text).length <= limit ? text.trim() : undefined;
            const takeaway = bounded(descriptor?.takeaway, 60);
            const note = bounded(descriptor?.note, 180);
            const points = Array.isArray(descriptor?.points) && descriptor.points.length <= 3
              ? descriptor.points.flatMap((entry: unknown) => {
                if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
                const point = entry as Record<string,unknown>;
                const title = bounded(point.title,24), text = bounded(point.text,120);
                return title && text && !/[<>\x00]/.test(title + text) ? [{title,text}] : [];
              }) : [];
            const context = bounded(descriptor?.context, 100);
            const skeleton = skeletonNames.find(name => name === descriptor?.skeleton);
            const length = descriptor?.proseLength;
            let evidenceProse: FigureAnchor["evidenceProse"];
            if (skeleton === "evidence" && typeof length === "number" && Number.isSafeInteger(length)
                && length > 0 && length <= 1200 && body.startsWith("\n\n", end)) {
              const first = end + 2;
              const text = Array.from(body.slice(first,first+length*2)).slice(0,length).join("");
              const last = first + text.length;
              if (text.trim() && Array.from(text).length === length && (last === body.length || body.startsWith("\n\n",last))) {
                evidenceProse = {start:first,end:last};
              }
            }
            const placements = relation === "composition" && names.length === titles.length
              ? descriptor?.tree === undefined
                ? compositionPlacements(descriptor?.placements,names,Boolean(takeaway || note || points.length || context || evidenceProse))
                : compositionTree(descriptor.tree,names,Boolean(takeaway || note || points.length || context || evidenceProse)) : undefined;
            if (placements) layout = "composition";
            const insights = new Map<string,string>();
            const inputInsights = descriptor?.insights;
            if (inputInsights && typeof inputInsights === "object" && !Array.isArray(inputInsights)) {
              const records = inputInsights as Record<string,unknown>;
              for (const name of names) {
                const insight = Object.hasOwn(records,name) && bounded(records[name],80);
                if (insight) insights.set(name,insight);
              }
            }
            const annotations = new Map<string, FigureAnnotation>();
            if (Array.isArray(descriptor?.annotations)) for (const entry of descriptor.annotations.slice(0,3)) {
              if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
              const {figure,text,node,series,category} = entry;
              const label = bounded(text,24);
              if (typeof figure !== "string" || !names.includes(figure) || annotations.has(figure) || !label ||
                /[\r\n{}]/.test(label)) continue;
              const nodeId = bounded(node,80), seriesName = bounded(series,80), categoryName = bounded(category,80);
              if (nodeId && series === undefined && category === undefined) annotations.set(figure,{node:nodeId,text:label});
              else if (node === undefined && seriesName && categoryName)
                annotations.set(figure,{series:seriesName,category:categoryName,text:label});
            }
            anchors.push({start, end, titles: names, layout, heading, proseStart,
              relation: relation === "compare" || relation === "sequence" || relation === "explain"
                || relation === "parallel" || relation === "support" || relation === "overview" || relation === "canvas" || relation === "composition" ? relation : undefined,
              auto: relation === undefined && layout === "reading" && hint !== "reading", share: columnShare, context, insights, annotations, placements, skeleton: placements ? skeleton : undefined, evidenceProse: placements ? evidenceProse : undefined,
              ...(takeaway || note || points.length ? {narration: {takeaway, note, ...(points.length ? {points} : {})}} : {})});
          }
        } catch { /* Malformed HTML comments are omitted by Markdown. */ }
      }
    }
    start = end + 1;
  }
  return anchors;
}

/** Current validated evidence includes compound native visual panels. */
export function isEvidence(node: import("../contracts/panel").PanelNode): boolean {
  return hasVisualContent(node);
}

export function hasPanelComposition(node: import("../contracts/panel").PanelNode): boolean {
  if ((node.type === "row" && node.share !== undefined) || (node.type === "group" && node.surface !== undefined)) return true;
  return "children" in node && node.children.some(hasPanelComposition);
}

/** Width is a renderer concern: a prominent card may contain a small drawing. */
export function reportPlotSpace(chart: import("../contracts/panel").PanelNode) {
  if (chart.type === "diagram") {
    const longest = Math.max(0, ...chart.nodes.map(item=>Array.from(item.label).length));
    const fanout = new Map<string,number>();
    for (const edge of chart.edges) fanout.set(edge.from,(fanout.get(edge.from) ?? 0) + 1);
    const compact = (chart.kind === "flow" || chart.kind === "state") && chart.direction !== "right" &&
      (chart.flowLanes ?? 1) <= 2 && chart.edges.length <= chart.nodes.length * 1.5 &&
      longest <= 30 && [...fanout.values()].every(n => n <= 2);
    return compact ? "regular" : "wide";
  }
  if (chart.type === "matrix") return "wide";
  if (chart.type === "table") {
    const {measure} = tableGeometry(chart.columns,chart.rows,true);
    return measure.min > 880 ? "wide" : measure.ideal < 650 ? "compact" : "regular";
  }
  if (chart.type !== "chart") return "regular";
  if (["heatmap", "sankey", "treemap", "relation", "map"].some(kind => kind === chart.kind)) return "wide";
  const labels = chart.categories ?? [];
  const longest = labels.reduce((max,label)=>Math.max(max,Array.from(label).length),0);
  if (labels.length > 18 || longest > 18 || chart.series.length * labels.length > 36) return "wide";
  if (["bar","line","area"].includes(chart.kind) && !chart.horizontal && chart.series.length === 1
    && labels.length >= 2 && labels.length <= 6 && longest <= 9) return "compact";
  return "regular";
}

type FigureReference = {title: string; labels: string[]};

// If the model omitted placements, honor only unambiguous evidence already
// written in its Markdown: section title, exact table row label, or a unique
// occurrence in a section. Ignore the opening summary and never match code.
export function inferFigureAnchors(body: string, figures: FigureReference[]): FigureAnchor[] {
  const sections: {title: string; start: number; end: number; proseStart: number; text: string; rows: string[]; figures: string[]}[] = [];
  let fence = "", offset = 0;
  const labelText = (value: string) => value.replace(/[*_`]/g, "").replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
  for (const line of body.split("\n")) {
    const block = line.match(fenceLine);
    let current = sections.at(-1);
    const heading = !fence && !block && line.match(/^ {0,3}#{1,6}[ \t]+(.+)$/);
    if (heading) {
      if (current) current.end = offset;
      sections.push({title: labelText(heading[1]), start: offset, end: body.length, proseStart: offset + line.length + 1, text: "", rows: [], figures: []});
    } else if (block) {
      if (!fence) fence = block[1];
      else if (block[1][0] === fence[0] && block[1].length >= fence.length && !block[2].trim()) fence = "";
    } else if (!fence && current) {
      current.text += line + "\n";
      const cells = line.trim().replace(/^\|/, "").split("|");
      if (cells.length > 1) current.rows.push(labelText(cells[0]));
    }
    offset += line.length + 1;
  }
  if (!sections.length) return [];
  for (const figure of figures) {
    const labels = [...new Set(figure.labels.map(labelText))]
      .filter(label => /^[\p{L}\p{N}]/u.test(label) && Array.from(label).length >= 2);
    const rank = sections.map(section => labels.reduce((best, label) =>
      Math.max(best, section.title === label ? 4 : section.title.includes(label) ? 3 : section.rows.includes(label) ? 2
        : section.text.includes(label) ? 1 : 0), 0));
    const highest = Math.max(...rank);
    const best = rank.indexOf(highest);
    if (highest > 0 && best === rank.lastIndexOf(highest)) sections[best].figures.push(figure.title);
  }
  return sections.flatMap(section => {
    const end = section.end;
    // These are existing validated blocks stacked in one reading section; the
    // model-authored placement marker limit does not cap inferred charts.
    return section.figures.length && section.text.trim()
      ? [{start:end, end, titles:section.figures, layout:"reading", heading:section.title, proseStart:section.proseStart, auto:true}] : [];
  });
}

// A natural-language layout edit may address a unique existing Markdown section
// even if the original answer didn't place a figure in it.
export function sectionEnd(body: string, title: string): number | undefined {
  let fence = "", offset = 0;
  const headings: {title: string; start: number}[] = [];
  for (const line of body.split("\n")) {
    const block = line.match(fenceLine);
    if (block) {
      if (!fence) fence = block[1];
      else if (block[1][0] === fence[0] && block[1].length >= fence.length && !block[2].trim()) fence = "";
    } else if (!fence) {
      const match = line.match(/^ {0,3}#{1,6}[ \t]+(.+)$/);
      if (match) headings.push({title: match[1].trim(), start: offset});
    }
    offset += line.length + 1;
  }
  const matches = headings.flatMap((heading, i) => heading.title === title ? [i] : []);
  return matches.length === 1 ? headings[matches[0] + 1]?.start ?? body.length : undefined;
}
