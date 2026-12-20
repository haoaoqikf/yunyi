/** A model-authored desktop layout. Coordinates are grid units, never CSS values. */
export type CompositionCell = {
  item: string;
  col: number;
  span: number;
  row: number;
  rows: number;
  treatment?: "open" | "card";
};
export const readingCell = "$reading";

export function compositionPlacements(input: unknown, titles: readonly string[], withReading: boolean): CompositionCell[] | undefined {
  const expected = new Set([...titles, ...(withReading ? [readingCell] : [])]);
  if (!Array.isArray(input) || titles.length < 1 || expected.size !== titles.length + Number(withReading)
      || titles.includes(readingCell) || input.length !== expected.size) return;
  const result: CompositionCell[] = [];
  const taken = new Set<number>();
  for (const value of input) {
    if (!value || Array.isArray(value) || typeof value !== "object") return;
    const {item,col,span,row,rows,treatment} = value;
    if (typeof item !== "string" || !expected.delete(item) ||
        !Number.isSafeInteger(col) || col < 1 || !Number.isSafeInteger(span) || span < 3 || col + span > 13 ||
        !Number.isSafeInteger(row) || row < 1 || !Number.isSafeInteger(rows) || rows < 1 || rows > 4 || row + rows > 7 ||
        (treatment !== undefined && (item !== readingCell || (treatment !== "open" && treatment !== "card")))) return;
    for (let y = row; y < row + rows; y++) {
      for (let x = col; x < col + span; x++) {
        const cell = 12 * y + x;
        if (taken.has(cell)) return;
        taken.add(cell);
      }
    }
    result.push({item,col,span,row,rows,treatment});
  }
  return result;
}

/** Small declarative tree over known slots. Compile to the existing 12 × 6
 * coordinates so both authored forms use the same overlap and range checks. */
export function compositionTree(input: unknown, titles: readonly string[], withReading: boolean): CompositionCell[] | undefined {
  type Item = {name: string; treatment?: "open" | "card"} | {across: boolean; children: Item[]; weights?: number[]};
  let budget = 12;
  const parse = (value: unknown, depth: number): Item | undefined => {
    if (--budget < 0 || depth > 4 || !value || typeof value !== "object" || Array.isArray(value)) return;
    const n = value as Record<string, unknown>;
    if (typeof n.item === "string") {
      if (n.treatment !== undefined && (n.item !== readingCell || (n.treatment !== "open" && n.treatment !== "card"))) return;
      return {name:n.item,treatment:n.treatment};
    }
    if (!Array.isArray(n.children) || n.children.length < 2 || n.children.length > 4) return;
    const kind = n.kind;
    if (typeof kind !== "string" || !["row","column","main","equal","inline","flow"].includes(kind)) return;
    const children = n.children.map(child=>parse(child,depth+1));
    if (!children.every((child): child is Item => Boolean(child))) return;
    if ((kind === "main" || kind === "inline") && children.length !== 2) return;
    if (kind === "inline" && !children.some(child=>"name" in child && child.name === readingCell)) return;
    return {across:kind !== "column" && kind !== "flow",children,
      ...(kind === "main" ? {weights:[2,1]} : kind === "inline" ? {weights:[3,2]} : {})};
  };
  const root = parse(input,0);
  if (!root) return;
  const required = (item: Item, across: boolean): number => "name" in item ? (across ? 3 : 1)
    : item.across === across ? item.children.reduce((sum,child)=>sum+required(child,across),0)
      : Math.max(...item.children.map(child=>required(child,across)));
  const result: CompositionCell[] = [];
  const place = (item: Item, col: number, span: number, row: number, rows: number) => {
    if ("name" in item) {
      result.push({item:item.name,col,span,row,rows,treatment:item.treatment});
      return;
    }
    const axis = item.across ? span : rows;
    const minima = item.children.map(child=>required(child,item.across));
    const weights = item.weights ?? item.children.map(()=>1);
    const weightTotal = weights.reduce((a,b)=>a+b,0);
    // Preserve equal weights when no intrinsic minimum differs; distribute
    // remainder from the leading slot and never lose a column to rounding.
    const preferred = weights.map(weight=>axis*weight/weightTotal);
    const sizes = minima.map((min,index)=>Math.max(min,Math.floor(preferred[index])));
    let unassigned = axis - sizes.reduce((a,b)=>a+b,0);
    while (unassigned !== 0) {
      const eligible = sizes.flatMap((v,i)=>unassigned > 0 || v > minima[i] ? [i] : []);
      const best = eligible.reduce((a,b)=>unassigned > 0 ? preferred[b]-sizes[b] > preferred[a]-sizes[a] ? b : a
        : sizes[b]-preferred[b] > sizes[a]-preferred[a] ? b : a);
      sizes[best] += Math.sign(unassigned);
      unassigned -= Math.sign(unassigned);
    }
    let offset = 0;
    item.children.forEach((child,index)=>{
      const size = sizes[index];
      place(child,col+(item.across ? offset : 0),item.across ? size : span,row+(item.across ? 0 : offset),item.across ? rows : size);
      offset += size;
    });
  };
  const rows = required(root,false);
  if (required(root,true) > 12 || rows > 4) return;
  place(root,1,12,1,rows);
  return compositionPlacements(result,titles,withReading);
}
