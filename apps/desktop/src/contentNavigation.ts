import type { ChatMessage, ResourceReference } from "./client";
import { webUrl } from "./webLink";

export type Placement = "temporary" | "compare" | "stack" | "switch";
export type ContentTarget = {kind:"web";url:string} | {kind:"resource";resource:ResourceReference};
export type TargetRequest = {kind:"web";url:string;source?:number} | {kind:"resource";id:string;version:number};

const opening = /(?:打开|展开|查看|显示|调出|看看)/;
const compare = /并排|对照|对比|放在(?:旁边|右边)|(?:右边|右侧|旁边)(?:打开|展开|查看|显示|调出|看看)|一边.*一边|一起看|同时看/;
const below = /(?:放|挪|移)(?:到|在)?(?:图表|工作台|当前(?:结果|分析))?的?下面|上下阅读/;
const switching = /先不看|切换到|换个任务|离开(?:这|当前)|看看另一个项目/;

// Local view shortcuts must not consume an instruction's independent next step.
const nextClause = /(?:[，,。；;\n]\s*(?:(?:然后|接着|再|同时|顺便|并且|并)\s*)?|(?:然后|接着|再|同时|顺便|并且|并)\s*)/;
const actionLead = /(?:(?:请|帮我|给我|把结果|将结果|把它)\s*)*/;
const action = /(?:分析|计算|统计|筛选|总结|解释|对比|比较(?!方便|清楚|直观|好看)|生成|绘制|导出|保存|写入|发送|删除|下载|创建|执行)/;
const comparison = /(?:和|跟|与)[^，,。；;\n]{1,36}(?:对比|比较(?!方便|清楚|直观|好看))/;
const additionalWork = new RegExp(nextClause.source + actionLead.source + "(?:" + action.source + "|" + comparison.source + ")");
export function hasAdditionalWork(text: string) {
  // An explicitly quoted title can contain action words without requesting them.
  return additionalWork.test(text.replace(/「[^」\n]*」|“[^”\n]*”|"[^"\n]*"/g, " 引用 "));
}
export function opensChart(input: string) {
  return /^(?:请(?:帮我)?|帮我)?\s*(?:打开|展开|查看|调出)(?:刚才|当前|这个|那个|的|\s)*[^，。！？?!\n]{0,18}(?:图表|图|面板)[。！!]?$/u.test(input.trim());
}
export function requestedPlacement(text: string): Placement {
  return below.test(text) ? "stack" : compare.test(text) ? "compare" : switching.test(text) ? "switch" : "temporary";
}

// A compound instruction belongs to the answering agent, not the local
// “open an existing thing” shortcut. The primary clause must request work;
// “看一下，打开网页” and “打开网页，我想并排对照” remain direct opens.
export function asksForAnswerAndSource(text:string) {
  return /^(?:(?:请|帮我|再|顺便|一边)\s*)*(?:解释|分析|比较|对比|总结|梳理|说明|说说|给我(?:讲|分析|比较|解释)|给出|整理|研究|列出|画|生成|制作|做|把[^。；;\n]{1,36}(?:画|做|改))/.test(text.trim())
    && /[，,；;。]|(?:并|再|同时|顺便|然后)(?:把|打开|放|展示)|一边.*一边/.test(text)
    && /打开|放在|放到|一起看|一起对照|同屏|并排/.test(text);
}

function linkedUrls(text: string) {
  return [...new Set(Array.from(
    text.matchAll(/https?:\/\/[^\s<>“”"。，！？？」】）〉》]+/gi),
    ([raw]) => {
      if (raw.length > 2052) return "";
      let url = raw.replace(/\.+$/, "");
      // Sentence / Markdown delimiters are outside the address; a balanced
      // parenthesized path (or bracketed IPv6 host) belongs to the address.
      while (/[)\]]$/.test(url)) {
        const closer = url.at(-1);
        const opener = closer === ")" ? "(" : "[";
        const depth = Array.from(url).reduce((n, ch) => n + (ch === opener ? 1 : ch === closer ? -1 : 0), 0);
        if (depth >= 0) break;
        url = url.slice(0, -1).replace(/\.+$/, "");
      }
      return url;
    },
  ).filter(value => webUrl(value)))];
}

export function contentCommand(input:string) {
  const text = input.trim();
  // Reject quotes, examples, questions about mechanics, and commands with a
  // business write verb. Only navigation is routed to the read-only selector.
  if (asksForAnswerAndSource(text) || hasAdditionalWork(text) || !opening.test(text)
      || /^(?:(?:请|帮我|替我|给我|麻烦|直接|试着|尝试|试试|先|再)\s*)*(?:[「“`]|为什么|怎么|如何|能否|可不可以|举例|假设|不要|别打开|下载|导出|写入|生成|创建|制作|重新(?:做|生成|创建)|覆盖)/.test(text)
      || /(?:然后|并且|并|顺便|再)(?:帮我|把它)?\s*(?:下载|导出|写入|生成|创建|覆盖|执行)/.test(text))
    return null;
  if (/外部浏览器|系统浏览器/.test(text)) return null; // Existing explicit toolbar action remains available.
  const urls = linkedUrls(text);
  if (urls.length > 1) return null;
  const url = urls[0];
  const source = /(?:原文|原始(?:文档|文件))/.test(text);
  const kind = url || /网页|网站|链接|\.html?\b/i.test(text) ? "web"
    : /\.(?:md|txt|pdf)\b/i.test(text) ? "document"
    : source ? "source"
    : /文档|PDF|文件/i.test(text) ? "document" : null;
  if (!kind) return null;
  return {text,kind, placement: requestedPlacement(text), url,
    recent: source && /(?:打开|查看|显示|展开|调出|看看)(?:这份|那份|刚才的)?(?:原文|原始文档|原始文件)(?:[。！!]|$)/.test(text) || /^(?:请(?:帮我)?|帮我)?\s*(?:把|将)?\s*(?:打开|查看|显示|展开)?(?:这|那|刚才)(?:个|张|份|一份|的|生成的|做的|保存的)?(?:网页|网站|链接|文档|PDF|文件|原文)|^(?:打开|查看|显示)(?:网页|原文)$/.test(text)};
}

function matches(ref: ResourceReference, kind: string) {
  if (ref.kind === "web") return kind === "web" || kind === "source";
  if (kind === "web") return false;
  return ["document","code","pdf"].includes(ref.kind) && (kind === "source" || !/\.(?:csv|xlsx)$/i.test(ref.name));
}
type SourceChoice = {target:ContentTarget;label:string;source:number};

function contextualMessage(messages: ChatMessage[], selected?: number) {
  return selected !== undefined ? messages.find(message => message.id === selected)
    : [...messages].reverse().find(message => message.role === "云仪" && message.status === "完成");
}

export function contextualSources(messages: ChatMessage[], selected?: number): SourceChoice[] {
  const recent = contextualMessage(messages, selected);
  if (!recent) return [];
  const parent = messages.find(message => message.id === recent.reply_to);
  const refs = new Map<string, SourceChoice>();
  for (const message of [recent, parent]) {
    if (!message) continue;
    for (const resource of message.resources ?? []) if (matches(resource, "source")) {
      const key = resource.id + "/" + resource.version;
      if (!refs.has(key)) refs.set(key, {target:{kind:"resource", resource},label:resource.name,source:message.id});
    }
  }
  const urls = linkedUrls(recent.body);
  return [...refs.values(), ...Array.from(urls, url => ({target:{kind:"web" as const,url},label:url,source:recent.id}))];
}

export function contextualTarget(command: NonNullable<ReturnType<typeof contentCommand>>, messages: ChatMessage[],
                                 current?: ContentTarget, selected?: number): TargetRequest | undefined {
  if (command.url) return {kind:"web",url:command.url};
  const recent = contextualMessage(messages, selected);
  const refs = [...(recent?.resources ?? []), ...(messages.find(m=>m.id === recent?.reply_to)?.resources ?? [])];
  if (command.kind !== "source" && command.recent && current?.kind === "resource" && matches(current.resource,command.kind))
    return {kind:"resource",id:current.resource.id,version:current.resource.version};
  const namedRefs = (resources: ResourceReference[]) => [...new Map(resources
    .filter(ref=>matches(ref,command.kind) && command.text.toLocaleLowerCase().includes(ref.name.toLocaleLowerCase()))
    .map(ref=>[ref.id+"/"+ref.version,ref])).values()];
  const allNamed = namedRefs(messages.flatMap(message=>message.resources ?? []));
  // The open result owns its own revision. Repeated generations of the same
  // resource should not make an explicit filename unusable within that result.
  const here = namedRefs(refs);
  const sameResource = allNamed.every(ref => ref.id === here[0]?.id);
  const named = here.length === 1 && sameResource ? here : allNamed;
  if (named.length === 1) return {kind:"resource",id:named[0].id,version:named[0].version};
  if (named.length > 1 || !command.recent) return undefined;
  if (command.kind === "source") {
    const candidates = contextualSources(messages, selected);
    if (candidates.length !== 1) return undefined;
    const {target, source} = candidates[0];
    return target.kind === "web" ? {...target, source}
      : {kind:"resource",id:target.resource.id,version:target.resource.version};
  }
  const targets = [...new Map(refs.filter(r=>matches(r,command.kind)).map(r=>[r.id+"/"+r.version,r])).values()];
  const urls = command.kind === "web" && !targets.length
    ? linkedUrls(recent?.body ?? "") : [];
  if (targets.length === 1 && !urls.length) return {kind:"resource",id:targets[0].id,version:targets[0].version};
  if (urls.length === 1 && recent && !targets.length) return {kind:"web",url:urls[0],source:recent.id};
  return undefined;
}

export type LayoutEdit = "wider" | "narrower" | "primary_wider" | "primary_narrower" | "compare" | "stack" | "temporary" | "undo";
export type PreviewLayout = {placement:Placement; share:number};
export const initialLayout: PreviewLayout = {placement:"temporary",share:48};

export function layoutCommand(text:string): LayoutEdit | undefined {
  text = text.trim().replace(/[。！!]$/, "");
  if (!text || /[?？]/.test(text) || hasAdditionalWork(text) || /^(?:为什么|怎么|如何|假如|能否|不要|例子|比如)|(?:打开|查看|调出).*?(?:网页|文件|表格)/.test(text)) return;
  if (/恢复(?:刚才|之前|上次)?(?:的)?布局|撤销(?:刚才的)?布局(?:调整)?/.test(text)) return "undo";
  if (/只看(?:这个|该)?(?:网页|预览|原文)|(?:网页|预览|原文)(?:用|改为|改成)?全(?:宽|屏)/.test(text)) return "temporary";
  if (below.test(text) || /(?:放|挪|移)到下面|上下(?:排列|排布)/.test(text)) return "stack";
  // A request to compare data or open a comparison chart is not a layout edit.
  if (!/^(?:请(?:帮我)?|帮我)?\s*(?:展开|打开|查看|生成|绘制|分析|比较|对比)/.test(text)
      && /并排|放在(?:旁边|右边)|一边.*一边|^(?:一起|同时|对照)看$/.test(text)) return "compare";
  const delta = /(?:大|宽|高|放大|拉宽|拉高)(?:一?点|一些)?$/.test(text) ? "wider"
    : /(?:小|窄|矮|缩小|缩窄|收窄)(?:一?点|一些)?$/.test(text) ? "narrower" : undefined;
  if (!delta) return;
  if (/图表|工作台|主内容/.test(text)) return delta === "wider" ? "primary_wider" : "primary_narrower";
  return /网页|预览|原文|文档|^(?:再)?(?:放大|缩小|大|小|宽|窄)/.test(text) ? delta : undefined;
}

export function editLayout(current:PreviewLayout, edit: Exclude<LayoutEdit,"undo">):PreviewLayout {
  if (edit === "compare" || edit === "stack" || edit === "temporary") return {...current,placement:edit};
  const placement = current.placement === "stack" || current.placement === "compare" ? current.placement : "compare";
  return {placement,share:boundedShare(current.share + (edit === "wider" || edit === "primary_narrower" ? 8 : -8))};
}

const edits = new Set<LayoutEdit>(["wider","narrower","primary_wider","primary_narrower","compare","stack","temporary","undo"]);
export function isLayoutEdit(value: unknown): value is LayoutEdit {
  return typeof value === "string" && edits.has(value as LayoutEdit);
}
export function needsLayoutPlanner(text:string) {
  return !hasAdditionalWork(text) && !/[?？]|^(?:不要|不要再|怎么|为什么|假如)|生成|导出|删除|筛选|统计/.test(text)
    && /(?:重新|再|调整|整理|优化|改一改).{0,8}(?:布局|摆放|排版|空间)|(?:布局|摆放|排版).{0,8}(?:重新|调整|整理|优化)|(?:两块|两边|窗口|网页).{0,8}(?:有点挤|看不下|不够宽)/.test(text);
}

export function externalContentCommand(text:string) {
  if (!/^(?:请(?:帮我)?|帮我)?\s*(?:(?:用|在)(?:系统|默认|外部)浏览器(?:中)?\s*打开|打开.+(?:在|用)(?:系统|默认|外部)浏览器)/.test(text.trim())) return null;
  const urls = linkedUrls(text);
  return {url:urls.length === 1 ? urls[0] : undefined,ambiguous:urls.length > 1};
}

export function boundedShare(value:number) {
  return Math.round(Math.min(66,Math.max(34,value)));
}
