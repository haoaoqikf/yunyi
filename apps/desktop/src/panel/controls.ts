import type { PanelInputValue, PanelStateDecl, PanelFilter, PanelNode } from "../contracts/panel";
import type { PanelValues } from "./runtime";
import { formatValue } from "./format";

export function sameInput(a: PanelInputValue | undefined, b: PanelInputValue | undefined) {
  return Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x,i)=>x===b[i]) : a===b;
}

export function validInput(decl: PanelStateDecl, value: PanelInputValue): boolean {
  const bounds = (v: number) => Number.isFinite(v) &&
    (typeof decl.min !== "number" || v >= decl.min) &&
    (typeof decl.max !== "number" || v <= decl.max);
  switch (decl.kind) {
    case "number": return typeof value === "number" && bounds(value);
    case "boolean": return typeof value === "boolean";
    case "text": return typeof value === "string" && [...value].length <= (decl.maxLength ?? 400);
    case "select": return typeof value === "number" && !!decl.options?.some(o=>o.value===value);
    case "multi": return Array.isArray(value) && new Set<number|string>(value).size===value.length &&
      value.every(v=>typeof v==="number" && !!decl.options?.some(o=>o.value===v));
    case "range": return Array.isArray(value) && value.length===2 &&
      value.every(v=>typeof v==="number" && bounds(v) && (v===decl.max ||
        Math.abs((v-Number(decl.min))/(decl.step??1)-Math.round((v-Number(decl.min))/(decl.step??1)))<1e-7)) && value[0]<=value[1];
    case "date": {
      const mode = decl.mode;
      const dates = Array.isArray(value) ? value : [value];
      return (mode==="range" ? Array.isArray(value) && dates.length===2 : !Array.isArray(value)) &&
        dates.every(x=>typeof x==="string" && validDate(x,mode==="datetime")
          && (typeof decl.min!=="string" || x>=decl.min) && (typeof decl.max!=="string" || x<=decl.max))
        && (dates.length<2 || dates[0]<=dates[1]);
    }
  }
}

function validDate(value:string, time:boolean) {
  if (!(time ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/).test(value)) return false;
  const date = new Date(value + (time ? ":00Z" : "T00:00:00Z"));
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,time?16:10)===value && !value.startsWith("0000");
}

export function requiredComplete(decl: PanelStateDecl, value: PanelInputValue) {
  return !decl.required || (typeof value === "string" ? !!value.trim() : !Array.isArray(value) || value.length>0);
}

export function describeInput(decl: PanelStateDecl, value: PanelInputValue | undefined): string {
  if (decl.kind==="multi" || decl.kind==="select") {
    const chosen: (string|number|boolean|undefined)[] = Array.isArray(value) ? value : [value];
    return decl.options?.filter(o=>chosen.includes(o.value)).map(o=>o.label).join("、") || "未选择";
  }
  if (decl.kind==="text") return typeof value==="string" && value ? "已填写" : "未填写";
  if (Array.isArray(value)) return value.join(" – ");
  if (typeof value==="string") return value.replace("T"," ");
  return formatValue(value,decl.format);
}

/** Filters operate only on immutable, declared labels or cell values. No model calls or expression evaluation. */
function matches(label: string, value: PanelInputValue | undefined, decl: PanelStateDecl): boolean {
  switch (decl.kind) {
    case "text": return typeof value==="string" && label.toLocaleLowerCase().includes(value.trim().toLocaleLowerCase());
    case "select":
    case "multi": {
      const keys: (string|number|boolean|undefined)[] = Array.isArray(value) ? value : [value];
      return !!decl.options?.some(o=>keys.includes(o.value) && o.label===label);
    }
    case "range": {
      if (!Array.isArray(value) || value.length!==2 || !/^[+-]?\d+(?:\.\d+)?$/.test(label.trim())) return false;
      const n = Number(label);
      return n>=Number(value[0]) && n<=Number(value[1]);
    }
    case "date": {
      // Reject ambiguous dates instead of silently coercing locale-dependent strings.
      const time = decl.mode==="datetime";
      if (!validDate(label,time)) return false;
      return Array.isArray(value) ? label>=String(value[0]) && label<=String(value[1]) : value===label;
    }
    default: return false;
  }
}
function passes(label:string, rules:PanelFilter[], values:PanelValues, state:PanelStateDecl[]) {
  return rules.every(rule=>{
    const declaration = state.find(d=>d.name===rule.bind);
    return !!declaration && matches(label,values[rule.bind],declaration);
  });
}
type Table = Extract<PanelNode,{type:"table"}>;
type Chart = Extract<PanelNode,{type:"chart"}>;
export function filterRows(node:Table, values:PanelValues, state:PanelStateDecl[]) {
  return !node.filters?.length ? node.rows : node.rows.filter(row=>node.filters!.every(rule=>
    passes(row[rule.column ?? -1] ?? "",[rule],values,state)));
}
export function filterChart(node:Chart, values:PanelValues, state:PanelStateDecl[]): Chart | null {
  if (!node.filters?.length) return node;
  const sr = node.filters.filter(f=>f.target==="series");
  const cr = node.filters.filter(f=>f.target==="category");
  const indices = (node.categories ?? []).flatMap((x,i)=>passes(x,cr,values,state)?[i]:[]);
  const series = node.series.filter(s=>passes(s.label,sr,values,state)).map(s=>({
    ...s,values:Array.isArray(s.values)?indices.map(i=>(s.values as (number|null)[])[i] ?? null):s.values,
  }));
  if (!series.length || !indices.length) return null;
  return {...node,categories:indices.map(i=>node.categories![i]),series};
}
