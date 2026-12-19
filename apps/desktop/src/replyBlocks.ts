/** Preserve unchanged identities across JSON snapshots: text streaming should
 * not redraw a chart, and adding an earlier block must not reassign its state. */
const signatures = new WeakMap<object,string>();
function signature(value: object) {
  const known = signatures.get(value);
  if (known !== undefined) return known;
  const next = JSON.stringify(value);
  signatures.set(value,next);
  return next;
}

export function preserveReplyBlocks<T extends object>(previous: T[] | undefined, next: T[] | undefined) {
  if (!previous?.length || !next?.length || previous === next) return next;
  const items = new Map<string,T[]>();
  for (const item of previous) {
    const key = signature(item);
    const group = items.get(key);
    if (group) group.push(item);
    else items.set(key,[item]);
  }
  const merged = next.map(item=>items.get(signature(item))?.shift() ?? item);
  return merged.length === previous.length && merged.every((item,i)=>item === previous[i]) ? previous : merged;
}

export function replyBlockKeys(parts: readonly {title: string; layout: {type: string}}[]) {
  const occurrences = new Map<string,number>();
  return parts.map(part => {
    const name = JSON.stringify([part.layout.type,part.title]);
    const ordinal = occurrences.get(name) ?? 0;
    occurrences.set(name,ordinal+1);
    return `result:${name}:${ordinal}`;
  });
}
