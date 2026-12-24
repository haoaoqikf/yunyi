import type { PanelNode } from "./client";
import { fullRow, groupMeasure, measureUnit, type Measure } from "./pageLayout";

/** Shared intrinsic measurements, independent of surface/material and model. */
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max,n));
const numericPattern = /^[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+|\d*\.\d+)(?:\.\d+)?(?:[eE][+−-]?\d+)?[%％]?$/;
const emptyValue = /^(?:—|–|-)?$/u;
const textPixels = (text: string) => Math.ceil(Array.from(text).reduce((n,c) =>
  n + (/\p{Script=Han}|\p{Extended_Pictographic}|[\u3000-\u30ff\uff00-\uffef]/u.test(c) ? 14 : /[MW@%]/.test(c) ? 11 : 7),0));

export function tableGeometry(columns: readonly string[], rows: readonly (readonly string[])[], sortable = false) {
  const cells = columns.map((title,index) => {
    const values = rows.map(row => row[index] ?? "");
    const present = values.filter(v=>!emptyValue.test(v.trim()));
    const numeric = present.length > 0 && present.every(v=>numericPattern.test(v.trim()));
    const longest = values.reduce((n,value)=>Math.max(n,textPixels(value)),0);
    const heading = textPixels(title) + (sortable ? 18 : 0);
    const minimum = clamp(Math.max(heading + 18, numeric ? longest + 20 : Math.min(longest + 20,100)),numeric ? 62 : 76,numeric ? 190 : 160);
    const ideal = clamp(Math.max(minimum, numeric ? 106 : 100, heading + 42, longest + 40),minimum,numeric ? 240 : 320);
    return {numeric,min:minimum,ideal};
  });
  const min = cells.reduce((n,c)=>n+c.min,0);
  const ideal = cells.reduce((n,c)=>n+c.ideal,0);
  // Small tables remain compact; long text and many columns can scroll locally.
  // The outer layout also reserves room for the common card padding.
  return {cells,min,ideal,measure:{min:min+24,ideal:ideal+24,max:ideal+52,
    height:76 + Math.min(12, rows.length)*32} satisfies Measure};
}

/** Nodes with independently rendered content participate in the same answer rail. */
export function hasVisualContent(node: PanelNode): boolean {
  if ("children" in node) return node.children.some(hasVisualContent);
  return node.type !== "text" && node.type !== "divider";
}

export function panelMeasure(node: PanelNode, density: "compact" | "regular" | "wide" = "regular", classify:(node:PanelNode)=>"compact"|"regular"|"wide"=()=>"regular"): Measure {
  if (node.type === "table") return tableGeometry(node.columns,node.rows,true).measure;
  if (node.type === "image") {
    if (node.size === "full") return fullRow;
    const ideal = node.size === "sm" ? 300 : node.size === "lg" ? 760 : 480;
    return {min:Math.min(ideal,310),ideal:ideal+32,max:ideal+64,
      height: node.aspect === "portrait" ? ideal*1.3 : node.aspect === "landscape" ? ideal*.65 : ideal};
  }
  if (node.type === "html") return node.size === "full" ? fullRow : {min:460,ideal:node.size === "lg" ? 850 : 620,height:480};
  if ("children" in node) {
    const children = node.children.filter(child=>child.type!=="divider").map(child=>panelMeasure(child,classify(child),classify));
    if (!children.length || children.some(child=>child===fullRow)) return fullRow;
    if (node.type === "row") return groupMeasure(children);
    if (node.type === "grid") {
      const cols = Math.max(1,Math.min(children.length,node.columns ?? 2));
      const rows: Measure[] = [];
      for (let i=0;i<children.length;i+=cols) rows.push(groupMeasure(children.slice(i,i+cols)));
      return {min:Math.max(...rows.map(m=>m.min)),ideal:Math.max(...rows.map(m=>m.ideal)),height:rows.reduce((n,m)=>n+m.height,0)};
    }
    const chrome = node.type === "group" ? 40 : 0;
    return {min:Math.max(...children.map(m=>m.min))+chrome,ideal:Math.max(...children.map(m=>m.ideal))+chrome,
      height:children.reduce((n,m)=>n+m.height,chrome) + Math.max(0,children.length-1)*16};
  }
  if (node.type === "chart" || node.type === "diagram" || node.type === "matrix")
    return density === "wide" || node.type === "matrix" ? fullRow : measureUnit(node.type === "diagram" ? "diagram" : density);
  if (node.type === "text") return measureUnit("text",node.text.length);
  if (node.type === "metric" || node.type === "icon" || node.type === "tag" || node.type === "progress")
    return {min:node.type==="metric" ? clamp(textPixels(node.label)+40,104,220):node.type==="icon"||node.type==="tag"?104:220,ideal:340,max:440,height:100};
  if (node.type === "timeline") {
    const lengths=node.items.map(item=>Math.max(textPixels(item.label),textPixels(item.detail??""),textPixels(item.time??"")));
    const longest=Math.max(0,...lengths);
    const ideal=clamp(longest+72,440,680);
    return {min:clamp(longest+40,300,420),ideal,max:ideal+64,
      height:100+node.items.reduce((sum,item,i)=>sum+66+Math.max(0,Math.ceil(lengths[i]/Math.max(1,ideal-68))-1)*22+(item.detail?18:0),0)};
  }
  return {min:300,ideal:460,height:node.type === "disclosure" ? 180 : 100};
}
