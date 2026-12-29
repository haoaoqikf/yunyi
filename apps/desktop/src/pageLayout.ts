/** A unit is indivisible in reading order. Widths and gaps use CSS pixels. */
export type Measure = { min: number; ideal: number; height: number; max?: number; heightAt?: (width: number) => number; controls?: boolean };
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

/** Estimate occupied height at the allocated readable width, not the whole canvas.
 * Use the actual text, paragraphs and CJK glyph widths for completed content. */
export function textMeasure(value: string, base = measureUnit("text", value.length)): Measure {
  const lines = value.trim().split(/\n+/).filter(Boolean).map(line =>
    Array.from(line.replace(/\*\*|^#{1,6}\s+/g,"")).reduce((sum,glyph) =>
      sum + (/[^\u0000-\u00ff]/u.test(glyph) ? 16 : 8),0));
  const heightAt = (width: number) => 24 + lines.reduce((sum,pixels) =>
    sum + 28*Math.max(1,Math.ceil(pixels/Math.max(120,Math.min(640,width-32)))),0)
    + Math.max(0,lines.length-1)*12;
  return {...base,height:heightAt(base.ideal),heightAt};
}
export function measuredHeight(measure: Measure, width: number) {
  return measure.heightAt?.(Math.min(width,measure.max??Infinity)) ?? measure.height;
}
export function stackMeasure(items: Measure[], gap = 16, chrome = 0): Measure {
  if (!items.length || items.some(item=>item===fullRow)) return fullRow;
  const ideal = Math.max(...items.map(item=>item.ideal))+chrome;
  const heightAt = (width:number) => chrome+items.reduce((sum,item)=>sum+measuredHeight(item,Math.max(1,width-chrome)),0)+gap*Math.max(0,items.length-1);
  return {min:Math.max(...items.map(item=>item.min))+chrome,ideal,height:heightAt(ideal),heightAt,controls:items.some(item=>item.controls)};
}

/** Reject a side-by-side candidate only for substantial, disproportionate
 * unused space (not ordinary breathing room or a compact, comparable peer). */
function rowBalance(heights: number[], widths: number[]) {
  const tallest = Math.max(...heights);
  const width = widths.reduce((sum,n)=>sum+n,0);
  const empty = heights.reduce((sum,h,i)=>sum+widths[i]*(tallest-h),0);
  const waste = tallest>0 && width>0 ? empty/(tallest*width) : 0;
  const severe = heights.some((h,i)=>tallest-h>=120 && h<tallest*.48 &&
    widths[i]*(tallest-h)>=tallest*width*.16);
  return {tallest,waste,severe};
}

export function groupMeasure(items: Measure[]): Measure {
  if (items.length === 1) return items[0];
  if (!items.length || items.some(item => item === fullRow)) return fullRow;
  return {
    min: items.reduce((sum, item) => sum + item.min, 0) + (items.length - 1) * 16,
    ideal: items.reduce((sum, item) => sum + item.ideal, 0),
    height: Math.max(...items.map(item => item.height)),
    controls:items.some(item=>item.controls),
    heightAt: width => Math.max(...items.map(item=>measuredHeight(item,(width-16*(items.length-1))*item.ideal/items.reduce((sum,m)=>sum+m.ideal,0)))),
  };
}

// Compare complete suffixes. Only adjacent units can share a row. Allocate
// whole tracks to the least satisfied unit first, including the gap budget.
export function fitRows(units: Measure[], width: number, gap: number, maxColumns = 12) {
  const pitch = (width + gap) / tracks;
  const cost = Array<number>(units.length + 1).fill(Infinity);
  const rows: number[][] = [];
  cost[units.length] = 0;
  for (let i = units.length - 1; i >= 0; i--) {
    const minimum: number[] = [];
    let used = 0;
    for (let j = i; j < units.length && j-i < maxColumns; j++) {
      const item = units[j];
      const span = Math.min(tracks, Math.max(1, Math.ceil((item.min + gap) / pitch)));
      if (used + span > tracks) break;
      used += span;
      minimum.push(span);
      const spans = minimum.slice();
      for (let free = tracks - used; free > 0; free--) {
        let target = 0;
        for (let k = 1; k < spans.length; k++) {
          if (spans[k] / units[i+k].ideal < spans[target] / units[i+target].ideal) target = k;
        }
        spans[target]++;
      }
      const widths = spans.map(n=>n*pitch-gap);
      const heights = widths.map((w,k)=>measuredHeight(units[i+k],w));
      const {tallest,severe} = rowBalance(heights,widths);
      if (spans.length>1 && severe && !units.slice(i,j+1).some(item=>item.controls)) continue;
      // Charge for vertical travel and empty area beside shorter content.
      // A final partial row is preferable to leaving the first screen empty.
      const waste = spans.reduce((sum, n, k) => {
        const unit = units[i+k];
        const occupied = Math.min(n * pitch - gap, unit.ideal);
        return sum + Math.max(0, n * pitch * tallest - occupied * heights[k]);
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
export function pageGrid(measures: Measure[], selector = "*", maxColumns = 12) {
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
      for (const row of fitRows(measures, width, gap, maxColumns)) {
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

/** Preserve the AI's proposed proportion when balanced. Otherwise compare
 * nearby readable proportions before falling back to ordinary reading order. */
export function balancedMainWidths(measures: Measure[], width:number, gap:number, share=6, tall=false) {
  const proposed = mainWidths(measures,width,gap,share,tall);
  if (!proposed) return;
  // A functional control lane is valuable even when physically shorter than its plot.
  if (measures.some(m=>m.controls)) return proposed;
  const support = tall ? measures.slice(1) : measures.slice(1,2);
  const evaluate = (columns: readonly [number,number]) => {
    const heights = [measuredHeight(measures[0],columns[0]),
      support.reduce((sum,m)=>sum+measuredHeight(m,columns[1]),0)+gap*Math.max(0,support.length-1)];
    return rowBalance(heights,[...columns]);
  };
  const original = evaluate(proposed);
  if (!original.severe) return proposed;
  let best: typeof proposed | undefined;
  let score = Infinity;
  for (const candidateShare of [4,5,6,7,8]) {
    const columns = mainWidths(measures,width,gap,candidateShare,tall);
    if (!columns) continue;
    const balance = evaluate(columns);
    // A slightly less empty but still severely unbalanced row is not a repair.
    if (balance.severe || balance.waste>0.30) continue;
    const cost = balance.tallest*(1+balance.waste)+Math.abs(candidateShare-share)*12;
    if (cost<score) { best=columns;score=cost; }
  }
  return best;
}

/** Figure and its attached narrative are one cognitive unit. The same
 * two-dimensional decision estimates its height before the outer grid fits it. */
export function companionMeasure(figure: Measure, note: Measure, gap=16): Measure {
  if (figure===fullRow) return fullRow;
  const stacked = stackMeasure([figure,note],gap);
  const heightAt = (width:number) => {
    const pair = balancedMainWidths([figure,note],width,gap,7);
    return pair ? Math.max(measuredHeight(figure,pair[0]),measuredHeight(note,pair[1])) : measuredHeight(stacked,width);
  };
  // Keep the normal standalone figure width as the preferred outer-column width.
  // The inner layout may use extra room when the outer unit gets a full row.
  return {...stacked,height:heightAt(stacked.ideal),heightAt};
}

/** Honor a model's primary/support proportion only inside actual readable
 * bounds. The same child identities remain mounted when a narrow canvas stacks. */
export function mainGrid(measures:Measure[],share=6,tall=false, primaryVar="--answer-main",supportVar="--answer-support") {
  return (el:HTMLElement|null) => {
    if (!el || measures.length<2) return;
    let previousWidth=-1, frame=0;
    const update=(width:number)=>{
      if(width<=0 || Math.abs(width-previousWidth)<1)return;
      previousWidth=width;
      const gap=parseFloat(getComputedStyle(el).columnGap)||16;
      const columns=balancedMainWidths(measures,width,gap,share,tall);
      el.dataset.mainFit=String(Boolean(columns));
      if(columns){
        el.style.setProperty(primaryVar,`${columns[0]}px`);
        el.style.setProperty(supportVar,`${columns[1]}px`);
      }
    };
    // After the intrinsic decision, check the settled geometry once per width.
    // Observe actual height changes (fonts, wrapped titles, chart notes) without
    // oscillating: a rejected split is latched until width or content changes.
    const checkActual=()=>{
      if (el.dataset.mainFit!=="true" || measures.some(m=>m.controls) ||
          !measures.some(m=>m.heightAt) || el.closest('[data-status="生成中"]')) return;
      const children=Array.from(el.children);
      if (children.length<2 || children.length!==measures.length) return;
      const a=children[0].getBoundingClientRect();
      const right=children.slice(1,tall?undefined:2).map(child=>child.getBoundingClientRect());
      const b=right[0];
      if(a.width<=0 || b.width<=0 || Math.abs(a.top-b.top)>4 || b.left<a.right-2)return;
      const balance=rowBalance([a.height,Math.max(...right.map(r=>r.bottom))-b.top],[a.width,b.width]);
      if(balance.severe)el.dataset.mainFit="false";
    };
    const schedule=()=>{
      if(typeof requestAnimationFrame==="undefined")return;
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(checkActual);
    };
    const style=getComputedStyle(el);
    update(el.clientWidth-parseFloat(style.paddingLeft||"0")-parseFloat(style.paddingRight||"0"));
    schedule();
    if(typeof ResizeObserver==="undefined")return ()=>cancelAnimationFrame(frame);
    const observer=new ResizeObserver(entries=>{
      const own=entries.find(entry=>entry.target===el);
      if(own)update(own.contentRect.width);
      schedule();
    });
    observer.observe(el);
    for(const child of Array.from(el.children))observer.observe(child);
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);};
  };
}
