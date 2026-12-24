/** A unit is indivisible in reading order. Widths and gaps use CSS pixels. */
export type Measure = { min: number; ideal: number; height: number; max?: number };
export const fullRow: Measure = {min: Infinity, ideal: Infinity, height: 0};
const tracks = 12;

export function measureUnit(kind: string, length = 0): Measure {
  switch (kind) {
    case "text": return {min: length > 320 ? 468 : 376, ideal: 560, height: 92 + Math.ceil(length / 26) * 24};
    case "compact": return {min: 408, ideal: 640, height: 414};
    case "regular": return {min: 516, ideal: 840, height: 470};
    case "diagram": return {min: 396, ideal: 624, height: 552};
    default: return fullRow;
  }
}

export function groupMeasure(items: Measure[]): Measure {
  if (items.length === 1) return items[0];
  if (!items.length || items.some(item => item === fullRow)) return fullRow;
  return {
    min: items.reduce((sum, item) => sum + item.min, 0) + (items.length - 1) * 16,
    ideal: items.reduce((sum, item) => sum + item.ideal, 0),
    height: Math.max(...items.map(item => item.height)),
  };
}

// Compare complete suffixes. Only adjacent units can share a row. Allocate
// whole tracks to the least satisfied unit first, including the gap budget.
export function fitRows(units: Measure[], width: number, gap: number) {
  const pitch = (width + gap) / tracks;
  const cost = Array<number>(units.length + 1).fill(Infinity);
  const rows: number[][] = [];
  cost[units.length] = 0;
  for (let i = units.length - 1; i >= 0; i--) {
    const minimum: number[] = [];
    let used = 0;
    let tallest = 0;
    for (let j = i; j < units.length; j++) {
      const item = units[j];
      const span = Math.min(tracks, Math.max(1, Math.ceil((item.min + gap) / pitch)));
      if (used + span > tracks) break;
      used += span;
      minimum.push(span);
      tallest = Math.max(tallest, item.height);
      const spans = minimum.slice();
      for (let free = tracks - used; free > 0; free--) {
        let target = 0;
        for (let k = 1; k < spans.length; k++) {
          if (spans[k] / units[i+k].ideal < spans[target] / units[i+target].ideal) target = k;
        }
        spans[target]++;
      }
      // Charge for vertical travel and empty area beside shorter content.
      // A final partial row is preferable to leaving the first screen empty.
      const waste = spans.reduce((sum, n, k) => {
        const unit = units[i+k];
        const occupied = Math.min(n * pitch - gap, unit.ideal);
        return sum + Math.max(0, n * pitch * tallest - occupied * unit.height);
      }, 0) / Math.max(1, width);
      const score = tallest + gap + (j === units.length - 1 ? 0.06 : 0.25) * waste + cost[j+1];
      if (score <= cost[i] + 0.01) {
        cost[i] = score;
        rows[i] = spans;
      }
    }
  }
  const result: number[][] = [];
  for (let i = 0; i < units.length; i += rows[i].length) result.push(rows[i]);
  return result;
}

/** React 19 callback ref. Keep DOM nodes, focus and disclosure state across resize. */
export function pageGrid(measures: Measure[], selector = "*") {
  return (element: HTMLElement | null) => {
    if (!element) return;
    const cells = Array.from(element.querySelectorAll<HTMLElement>(`:scope > ${selector}`));
    if (!cells.length || cells.length !== measures.length) return;
    let previous = -1;
    const layout = (width: number) => {
      if (!Number.isFinite(width) || width <= 0 || width === previous) return;
      previous = width;
      const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
      let index = 0;
      for (const row of fitRows(measures, width, gap)) {
        for (const span of row) {
          const cell = cells[index];
          cell.style.setProperty("--page-span", String(span));
          const limit = measures[index++].ideal;
          const maximum = measures[index-1].max;
          if (Number.isFinite(maximum ?? Infinity)) cell.style.setProperty("--page-limit", `${maximum}px`);
          else if (row.length === 1 && Number.isFinite(limit)) cell.style.setProperty("--page-limit", `${limit}px`);
          else cell.style.removeProperty("--page-limit");
        }
      }
    };
    const styles = getComputedStyle(element);
    layout(element.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight));
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => layout(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  };
}

/** Limit columns by their actual readable bounds rather than distributing
 * space to a narrow text column or compact visual merely because it exists. */
export function mainWidths(measures: Measure[], width: number, gap: number, share = 6, tall = false) {
  if (measures.length < 2) return undefined;
  const left=measures[0], supports=tall?measures.slice(1):measures.slice(1,2);
  const rightMin=Math.max(...supports.map(m=>m.min));
  const rightMax=Math.max(...supports.map(m=>m.max??Infinity));
  const leftMax=left.max??Infinity;
  const budget=Math.min(width-gap,leftMax+rightMax);
  if (budget<left.min+rightMin) return undefined;
  const primary=Math.max(left.min,budget-rightMax,Math.min(leftMax,budget-rightMin,budget*share/12));
  return [primary,budget-primary] as const;
}

/** Honor a model's primary/support proportion only inside actual readable
 * bounds. The same child identities remain mounted when a narrow canvas stacks. */
export function mainGrid(measures:Measure[],share=6,tall=false, primaryVar="--answer-main",supportVar="--answer-support") {
  return (el:HTMLElement|null) => {
    if (!el || measures.length<2) return;
    const update=(width:number)=>{
      if(width<=0)return;
      const gap=parseFloat(getComputedStyle(el).columnGap)||16;
      const columns=mainWidths(measures,width,gap,share,tall);
      el.dataset.mainFit=String(Boolean(columns));
      if(columns){
        el.style.setProperty(primaryVar,`${columns[0]}px`);
        el.style.setProperty(supportVar,`${columns[1]}px`);
      }
    };
    const style=getComputedStyle(el);
    update(el.clientWidth-parseFloat(style.paddingLeft||"0")-parseFloat(style.paddingRight||"0"));
    if(typeof ResizeObserver==="undefined")return;
    const observer=new ResizeObserver(([entry])=>update(entry.contentRect.width));
    observer.observe(el);
    return ()=>observer.disconnect();
  };
}
