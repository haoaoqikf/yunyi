import type { ReplyComponent } from "../contracts/panel";
import { readingCell, type CompositionCell } from "./compositionPlacement";

/** Match the declared focus geometry. Custom compositions and explicit
 * resize/move commands bypass this responsive continuation. */
export function focusViewportRoles(cells: readonly CompositionCell[], titles: readonly string[]) {
  const reading = cells.find(cell=>cell.item===readingCell);
  const main = cells.find(cell=>cell.item===titles[0]);
  if (!reading || !main || main.col!==1 || main.row!==1 || reading.row!==1 ||
    reading.col!==main.span+1 || reading.col+reading.span!==13 || reading.rows!==1) return;
  const peers = titles.slice(1).map(name=>cells.find(cell=>cell.item===name));
  if (peers.some((p,i)=>!p || p.col!==reading.col || p.span!==reading.span || p.row!==i+2 || p.rows!==1)) return;
  return new Map(titles.map((title,i)=>[title,i===0?"main":i===1?"support":"later"] as const));
}

/** Expose only the final observation of a verified static single series.
 * Missing final values, interactive selections and compound units stay charts. */
export function focusEvidenceValue(part: ReplyComponent | undefined) {
  const chart = part?.layout;
  if (!part || chart?.type!=="chart" || !["line","bar","area"].includes(chart.kind) ||
      part.period_binding || part.state.length || part.computed.length || chart.stack ||
      chart.series.length!==1 || !chart.categories?.length) return;
  const series = chart.series[0];
  const index = chart.categories.length-1;
  const values = series.values;
  if (!Array.isArray(values) || values.length!==chart.categories.length) return;
  const value = values[index];
  const unit = series.unit?.trim() || chart.y?.unit?.trim();
  if (!unit || (series.unit && chart.y?.unit && series.unit.trim()!==chart.y.unit.trim()) ||
      series.points ||
      typeof value!=="number" || !Number.isFinite(value)) return;
  return {category:chart.categories[index],value:`${String(value)} ${unit}`};
}
