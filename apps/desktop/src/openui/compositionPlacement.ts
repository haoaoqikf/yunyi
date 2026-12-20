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
