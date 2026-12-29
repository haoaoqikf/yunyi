import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";
import { fullRow, measureUnit, textMeasure, type Measure } from "./pageLayout";
import { tableGeometry } from "./contentMeasure";

type Node = {
  type: string; children?: Node[]; value?: string; url?: string; alt?: string; identifier?: string;
  position?: {start:{offset?:number};end:{offset?:number}};
};
export type MarkdownUnit = {kind:"text"|"table"|"media"|"mixed";start:number;end:number;source:string;measure:Measure;barrier?:boolean};
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkCjkFriendly);
const text = (node: Node): string => node.value ?? (node.type.startsWith("image") ? node.alt ?? "" : (node.children ?? []).map(text).join(""));
const start = (n:Node) => n.position?.start.offset ?? 0;
const end = (n:Node) => n.position?.end.offset ?? start(n);
const walk = (node:Node, pred:(n:Node)=>boolean):boolean => pred(node) || (node.children ?? []).some(child=>walk(child,pred));
const sourceLine = /^(?:来源|数据来源|参考资料|参考文献|附录|Sources?|References?)\s*[：:]?/i;

/** Read the same GFM grammar as the visible Markdown renderer. Code/list
 * boundaries and reference definitions are never guessed from pipe counts. */
export function markdownUnits(source:string, pending=false, isMedia:(href:string)=>boolean = ()=>false):MarkdownUnit[] | undefined {
  if (!source.includes("|") && !source.includes("![") && !source.includes("resource:")) return;
  const ast = parser.parse(source) as unknown as Node;
  const nodes = ast.children ?? [];
  const definitions = new Map(nodes.filter(n=>n.type==="definition").map(n=>[n.identifier,n]));
  const definitionSource = [...definitions.values()].map(n=>source.slice(start(n),end(n))).join("\n");
  const media = (n:Node) => (["image","link"].includes(n.type) && !!n.url && isMedia(n.url)) ||
    (["imageReference","linkReference"].includes(n.type) && isMedia(definitions.get(n.identifier)?.url ?? ""));
  const kind = (n:Node):MarkdownUnit["kind"] => n.type==="table" ? "table" :
    walk(n,media) ? "media" : walk(n,c=>c.type==="table") ? "mixed" : "text";
  const visual = nodes.filter(n=>kind(n)!=="text");
  if (!visual.length) return;
  // A final incomplete table or figure can still change its structure; keep its
  // original streamed text until a delimiter or completion confirms the block.
  const committed = (n:Node) => !pending || end(n)<source.trimEnd().length || /\r?\n\s*\r?\n\s*$/.test(source);
  if (!visual.some(committed)) return;
  // Keep global footnote identity and complex nested content intact.
  if (walk(ast,n=>n.type==="footnoteReference" || n.type==="footnoteDefinition"))
    return [{kind:"mixed",start:0,end:source.length,source,measure:fullRow,barrier:true}];
  const result:MarkdownUnit[] = [];
  let prose:Node[]=[];
  const flush=()=>{
    if (!prose.length) return;
    const first=prose[0],last=prose.at(-1)!;
    const value=source.slice(start(first),end(last));
    const barrier=prose.some(n=>n.type==="code" || n.type==="html" || n.type==="heading" || sourceLine.test(text(n).trim()));
    result.push({kind:"text",start:start(first),end:end(last),source:value,measure:barrier?fullRow:proseMeasure(value),barrier});
    prose=[];
  };
  for (const n of nodes) {
    if (n.type==="definition") continue;
    const k=kind(n);
    if (k==="text" || !committed(n)) {
      // Headings/source notes are boundaries, not unrelated peers.
      if (n.type==="heading" || sourceLine.test(text(n).trim()) || n.type==="code" || n.type==="html") {
        flush();prose.push(n);flush();
      } else prose.push(n);
      continue;
    }
    flush();
    const measure = k==="table" ? (()=>{const [header,...rows]=n.children??[];
      return tableGeometry((header?.children??[]).map(text),rows.map(row=>(row.children??[]).map(text))).measure;
    })() : k==="media" ? {min:300,ideal:580,max:760,height:370}:fullRow;
    result.push({kind:k,start:start(n),end:end(n),source:source.slice(start(n),end(n)),measure});
  }
  flush();
  // Matching Markdown definitions are part of the parser context, not extra
  // visible text. Reattach to preserve references across projected units.
  return result.map(unit=>definitionSource ? {...unit,source:unit.source+"\n\n"+definitionSource}:unit);
}
function proseMeasure(value:string):Measure {
  const length=Array.from(value).length;
  if(length>260)return textMeasure(value);
  // Short commentary should not demand a full reading-column width.
  return textMeasure(value,{min:280,ideal:length<100?400:480,height:80+Math.ceil(length/24)*24});
}

/** Use adjacent independent content only; preserve semantic/read order. */
export function markdownRows(units:MarkdownUnit[]) {
  const rows:MarkdownUnit[][]=[];
  let section:MarkdownUnit[]=[];
  const flush=()=>{
    if(!section.length)return;
    const first=section.findIndex(u=>u.kind!=="text");
    if(first<0) rows.push(...section.map(u=>[u]));
    else {
      // Opening prose remains an introduction when there is a related
      // following explanation. Otherwise the nearest prior paragraph can pair.
      const hasAfter=section.slice(first+1).some(u=>u.kind==="text");
      const begin=first>0 && !hasAfter ? first-1 : first;
      rows.push(...section.slice(0,begin).map(u=>[u]));
      rows.push(section.slice(begin));
    }
    section=[];
  };
  for(const unit of units) {
    if(unit.barrier){flush();rows.push([unit]);}
    else section.push(unit);
  }
  flush();
  return rows;
}

/** Explicit requests to preserve raw layout stay readable. Sync with core. */
export const preserveAnswerFormat = (question?:string) => /只(?:给|用|要)(?:文本|纯(?:文字|文本))|不要排版|保留原(?:文)?格式|保持原(?:样|(?:文)?格式)|只(?:给|用)Markdown|(?:全文|整篇)(?:连续|顺序)阅读|(?:输出|生成|给出|给我|展示|写出|返回|原样|原封不动|直接用|用|以).{0,12}(?:JSON|代码块|源码)|(?:JSON|代码块).{0,8}(?:示例|样例|文档|格式输出|格式返回)/i.test(question??"");

/** Resolve actual image/link nodes, including reference style, for attachment
 * de-duplication; code examples and unused definitions are not resources. */
export function markdownResourceUrls(source:string):string[] {
  if(!source.includes("resource:"))return [];
  const ast=parser.parse(source) as unknown as Node;
  const refs=new Map<string|undefined,string>();
  walk(ast,node=>{if(node.type==="definition"&&node.url)refs.set(node.identifier,node.url);return false;});
  const result=new Set<string>();
  walk(ast,node=>{
    const url=["image","link"].includes(node.type)?node.url:
      ["imageReference","linkReference"].includes(node.type)?refs.get(node.identifier):undefined;
    if(url?.startsWith("resource:"))result.add(url);
    return false;
  });
  return [...result];
}
