import type { ContentTarget } from "../contracts/resource";
import type { ChatMessage } from "../contracts/conversation";
import type { PanelFocus } from "../contracts/panel";
import { figureAndSource, possibleFigureLayout } from "../figureLayoutIntent";
import { possibleChartStyle } from "../chartStyleIntent";
import { canFilterQuarters, linkedPeriods, linkedRangeCommand, quarterRangeCommand, type PeriodView } from "../panel/sharedPeriod";
import { contextualTarget, type Placement } from "../contentNavigation";
import { call, errorText } from "../client";
import type { useWorkspaceSurfaces } from "../workspace/useWorkspaceSurfaces";

export type PresentationWait = { ticket: number; label: string; cancelled?: boolean };

export function handleFigureCommand({
  input, reading, messages, contentHost, panelFocus, composerRevision, setInput, setNotice,
  setInFlight, setPresentationWait, placeContent, fallback,
}: {
  input: string;
  reading: readonly ChatMessage[];
  messages: ChatMessage[];
  contentHost: Pick<ReturnType<typeof useWorkspaceSurfaces>, "panelPreview" | "invalidatePresentation" | "isPresentationCurrent">;
  panelFocus: PanelFocus | null;
  composerRevision: React.RefObject<number>;
  setInput: (text: string) => void;
  setNotice: (text: string) => void;
  setInFlight: React.Dispatch<React.SetStateAction<number>>;
  setPresentationWait: React.Dispatch<React.SetStateAction<PresentationWait | undefined>>;
  placeContent: (target: ContentTarget, placement: Placement) => void;
  fallback: () => void;
}): boolean {
  const { invalidatePresentation, isPresentationCurrent } = contentHost;
  const opened = contentHost.panelPreview.open;
  const scoped = opened && reading.some(message => message.id === opened.messageId) ? opened : undefined;
  const focused = panelFocus && reading.some(message => message.id === panelFocus.message) ? panelFocus : undefined;
  const reply = scoped?.messageId ?? focused?.message
    ?? [...reading].reverse().find(message => message.role === "云仪" && message.status === "完成")?.id;
  const figures = reply === undefined ? [] : reading.find(message => message.id === reply)?.detail.components ?? [];
  const chartTitles = figures.filter(part => part.layout.type === "chart").map(part => part.title);
  const visualTitles = figures.filter(part => ["chart", "diagram"].includes(part.layout.type)).map(part => part.title);
  const compound = figureAndSource(input, chartTitles);
  if (reply !== undefined && compound) {
    const {figure, open} = compound;
    const target = contextualTarget(open, messages, undefined, reply);
    if (!target) {
      setNotice("请给出具体的财报链接。当前图表和阅读位置已保留。");
      return true;
    }
    const placement = open.placement === "stack" ? "stack" : "compare";
    const revision = composerRevision.current;
    const ticket = invalidatePresentation();
    const block = scoped?.block ?? focused?.block;
    const current = () => composerRevision.current === revision && isPresentationCurrent(ticket);
    setNotice("");
    setInFlight(count => count + 1);
    setPresentationWait({ticket,label:"正在调整图表和打开资料"});
    void call<{target?:ContentTarget;notice?:string}>("workspace.open_content",{text:open.text,kind:open.kind,placement,target})
      .then(async evidence => {
        if (!current()) return;
        if (!evidence.target) { setNotice(evidence.notice || "没有找到可打开的资料。"); return; }
        const result = await call<{handled:boolean;notice?:string}>("chat.figure_layout",{
          reply_id:reply,text:figure,...(block === undefined ? {} : {block}),
        });
        if (!current()) return;
        if (!result.handled) { setNotice("请说出要调整的完整图表标题。"); return; }
        composerRevision.current++;
        setInput("");
        setNotice("");
        placeContent(evidence.target,placement);
      }).catch(error=>{ if (current()) setNotice(errorText(error)); })
      .finally(()=>{
        setInFlight(count=>count-1);
        setPresentationWait(value=>value?.ticket === ticket ? undefined : value);
      });
    return true;
  }
  const figureEdit = possibleFigureLayout(input, visualTitles);
  if (reply !== undefined && figures.length && (figureEdit || possibleChartStyle(input))) {
    const revision = composerRevision.current;
    const block = scoped?.block ?? focused?.block;
    setNotice("");
    setInFlight(count => count + 1);
    void call<{handled:boolean; changed?: string[]; notice?:string}>(figureEdit ? "chat.figure_layout" : "chat.chart_style", {
      reply_id: reply, text: input, ...(block === undefined ? {} : {block}),
    }).then(result => {
      if (composerRevision.current !== revision) return;
      if (!result.handled) {
        fallback();
        return;
      }
      composerRevision.current++;
      setInput("");
      setNotice(result.notice ?? (result.changed?.length ? `已更新配色：${result.changed.join("、")}。` : "图表已是这个配色。"));
    }).catch(error => {
      if (composerRevision.current === revision) setNotice(errorText(error));
    }).finally(() => setInFlight(count => count - 1));
    return true;
  }
  return false;
}

export function resolvePeriodCommand(input: string, reading: readonly ChatMessage[], views: ReadonlyMap<number, PeriodView>) {
  const years = linkedRangeCommand(input);
  const quarters = quarterRangeCommand(input);
  if (years === undefined && quarters === undefined) return;
  const answer = [...reading].reverse().find(message => message.role === "云仪");
  if (answer?.status !== "完成") return;
  const { id, detail } = answer;
  const parts = detail.components ?? [];
  const previous = views.get(id);
  let focus: PanelFocus | undefined;
  if (years === undefined) {
    if (!canFilterQuarters(parts, detail.visual_plan)) return;
    return { id, view: { ...previous, quarters: quarters || undefined }, focus };
  }
  const linked = linkedPeriods(parts);
  if (!linked) return;
  const end = linked.years.at(-1);
  const year = previous?.year && (!years || Number(previous.year) >= Number(end) - years + 1) ? previous.year : end;
  const first = linked.group[0]!;
  if (year) focus = {
    message: id, block: parts.indexOf(first), title: first.title, state: {}, metrics: [],
    label: `同源数据 · ${year} 年`, period: { year, ...(years ? { years } : {}) },
  };
  return { id, view: { ...previous, years: years || undefined, year }, focus };
}
