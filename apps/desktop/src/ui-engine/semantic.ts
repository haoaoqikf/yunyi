import type {AnswerPage, SemanticUnit} from "../contracts/conversation";

/** A graph is a presentation of immutable content references. A malformed
 * graph falls back to the legacy presentation, never drops answer content. */
export function semanticUnits(page: AnswerPage, pending=false): SemanticUnit[] | undefined {
  const graph=page.semantic;
  if (!graph || graph.version!==1 || !Array.isArray(graph.units) || !Array.isArray(graph.readingOrder) ||
      !Array.isArray(graph.relations) || graph.units.length===0 || graph.units.length>64) return;
  const units=new Map(graph.units.map(unit=>[unit.id,unit]));
  if (units.size!==graph.units.length || graph.readingOrder.length!==units.size ||
      new Set(graph.readingOrder).size!==units.size) return;
  const used=new Set<string>();
  const result:SemanticUnit[]=[];
  for (const id of graph.readingOrder) {
    const unit=units.get(id);
    if (!unit || !Array.isArray(unit.items) || !unit.items.length ||
        !["primary","secondary","detail"].includes(unit.importance) ||
        !["reading","heading","content"].includes(unit.role)) return;
    for (const ref of unit.items) {
      if (used.has(ref) || !pending && !page.blocks[ref] && !graph.fragments?.[ref]) return;
      used.add(ref);
    }
    result.push(unit);
  }
  // The adapter may replace an original text block by a partition of its
  // unicode offsets, but each original byte range is still covered exactly.
  for (const ref of used) {
    if (page.blocks[ref] || pending && !graph.fragments?.[ref]) continue;
    const parent=ref.split("~")[0];
    const source=page.blocks[parent];
    if (!source || !("start" in source) || used.has(parent) || !graph.fragments?.[ref]) return;
  }
  for (const [ref,block] of Object.entries(page.blocks)) {
    if (used.has(ref)) continue;
    if (!("start" in block)) return;
    let cursor=block.start;
    const pieces=Object.entries(graph.fragments??{}).filter(([key])=>key.startsWith(ref+"~")&&used.has(key))
      .map(([,part])=>part).sort((a,b)=>a.start-b.start);
    for (const part of pieces) {
      if (part.start!==cursor || part.end<=part.start || part.end>block.end) return;
      cursor=part.end;
    }
    if (cursor!==block.end) return;
  }
  return result;
}
