import type { ContentIconName } from "./design-system/icons/ContentIcon";
import type { TextStyle, TextTone } from "./design-system/textStyle";
import type { ChartAppearance } from "./design-system/charts/chartAppearance";
import type { StructuredSnapshot } from "./StructuredWorkspace";
import type { WorkbenchSnapshot } from "./DataWorkbench";
import type { DiagramNode } from "./panel/DiagramNode";
import validate from "virtual:yunyi-protocol";
import { invoke, browserClient, mobileClient, openMobileLink } from "./clientHost";

export const validEnvelope = validate;
export type Call = <T = Record<string, unknown>>(
  method: string,
  params?: Record<string, unknown>,
) => Promise<T>;

export const call: Call = async <T>(method: string, params = {}) => {
  const id = crypto.randomUUID();
  const request = { version: 1, kind: "request", id, method, params };
  const response = await invoke<{
    kind: string;
    id: string;
    error?: string;
    result: T;
  }>("core_request", { request });
  if (
    !validEnvelope(response) ||
    response.kind !== "response" ||
    response.id !== id
  ) {
    throw new Error("核心返回了不兼容的消息。");
  }
  if (response.error) throw new Error(response.error);
  return response.result;
};

export type Api = "anthropic" | "openai";
export interface Provider {
  id: string;
  name: string;
  api: Api;
  base_url: string;
  models: {
    id: string;
    context_window: number;
    max_output_tokens?: number;
    image_input?: "supported" | "unsupported" | "unknown";
  }[];
  has_key: boolean;
}
export interface ConfigInfo {
  name: string;
  label: string;
  affects: "answer" | "long_term" | "boundary";
  confirm: "direct" | "inline" | "surface";
  form: string | null;
  secret: boolean;
  options: string[];
  hint: string;
  configured: boolean;
  value: string;
}
export type AcpExecutor = "claude" | "codex";
export interface AcpStatus {
  default: AcpExecutor | "";
  agents: { id: AcpExecutor; label: string; version: string;
    state: "missing" | "available" | "connected" | "authenticated" | "login_required" }[];
}
export interface SettingsData {
  providers: Provider[];
  default: { id: string; model: string } | null;
  config?: ConfigInfo[];
}
/** 面板：模型现场组合的界面。字段与核心 `panels.py` 的登记一一对应。 */
export interface PanelFormat {
  style?: "number" | "percent" | "currency" | "compact";
  digits?: number;
  prefix?: string;
  suffix?: string;
}
export interface PanelExpr {
  expr: string;
  ast?: unknown[];
}
export type PanelValue = number | PanelExpr;
export interface PanelOption {
  value: number;
  label: string;
}
export type PanelInputValue = number | boolean | string | number[] | string[];
export interface PanelFilter {
  bind: string;
  target: "series" | "category" | "column";
  column?: number;
}
export interface PanelStateDecl {
  name: string;
  kind: "number" | "boolean" | "select" | "text" | "multi" | "date" | "range";
  label: string;
  default: PanelInputValue;
  min?: number | string;
  max?: number | string;
  step?: number;
  unit?: string;
  format?: PanelFormat;
  options?: PanelOption[];
  mode?: "date" | "datetime" | "range";
  maxLength?: number;
  placeholder?: string;
  required?: boolean;
}
export interface PanelComputed {
  name: string;
  expr: string;
  ast?: unknown[];
  format?: PanelFormat;
}
export interface PanelSequence {
  each: string;
  from: number;
  to: PanelValue;
  step: number;
  expr: string;
  ast?: unknown[];
}
export interface ChartTreeItem {
  label: string;
  value?: number;
  children?: ChartTreeItem[];
}
export interface PanelSeries {
  label: string;
  unit?: string;
  kind?: "line" | "bar";
  values?: (number | null)[] | PanelSequence;
  points?: [number, number | null][];
  samples?: number[];
  cells?: [number, number, number | null][];
  boxes?: [number, number, number, number, number][];
  links?: [number, number, number][];
  tree?: ChartTreeItem[];
}
export interface PanelTimelineItem {
  label: string;
  time?: string;
  detail?: string;
}

export interface PanelControlStyle {
  size?: "sm" | "md" | "lg";
  tone?: "neutral" | "accent";
  orientation?: "horizontal" | "vertical";
}
export type PanelNode =
  | DiagramNode
  | { type: "disclosure"; items: { label: string; detail: string }[] }
  | { type: "vstack"; children: PanelNode[] }
  | { type: "row"; share?: 5 | 6 | 7 | 8; children: PanelNode[] }
  | { type: "grid"; children: PanelNode[]; columns?: number }
  | { type: "divider" }
  | { type: "group"; title: string; surface?: "open" | "light" | "card"; children: PanelNode[] }
  | ({ type: "text"; text: string; bind?: string; tone?: TextTone | "body" | "strong" } & Omit<TextStyle, "tone">)
  | { type: "image"; resource: string; alt: string; caption?: string; size?: "sm" | "md" | "lg" | "full"; aspect?: "auto" | "square" | "landscape" | "portrait"; fit?: "contain" | "cover" }
  | { type: "html"; resource: string; title: string; summary?: string; mode?: "interactive" | "3d" | "audio"; size?: "md" | "lg" | "full"; aspect?: "auto" | "square" | "landscape" | "portrait" }
  | { type: "icon"; name: ContentIconName; label?: string; size?: "xs" | "sm" | "md" | "lg" | "xl"; tone?: "neutral" | "muted" | "accent" | "positive" | "negative" | "warning" }
  | {
      type: "metric";
      label: string;
      value: PanelValue;
      format?: PanelFormat;
      unit?: string;
      tone?: "normal" | "hero";
    }
  | { type: "tag"; text: string; tone?: "neutral" | "positive" | "warning" }
  | {
      type: "progress";
      label: string;
      value: PanelValue;
      max?: PanelValue;
      format?: PanelFormat;
    }
  | {
      type: "timeline";
      items: PanelTimelineItem[];
      select?: "item";
    }
  | {
      type: "matrix";
      title?: string;
      rows: number;
      columns: number;
      cells: [row: number, column: number, label: string, category?: string][];
    }
  | {
      type: "table";
      title?: string;
      columns: string[];
      rows: string[][];
      select?: "row";
      filters?: PanelFilter[];
    }
  | {
      type: "chart";
      kind: "line" | "bar" | "area" | "scatter" | "pie" | "ring" | "mixed" | "histogram" | "heatmap" | "boxplot" | "funnel" | "waterfall" | "sankey" | "relation" | "treemap";
      title?: string;
      x: { label: string; unit?: string };
      y?: { label: string; unit?: string };
      yCategories?: string[];
      graphNodes?: string[];
      binCount?: number;
      legend?: boolean;      stack?: boolean;
      horizontal?: boolean;
      palette?: "blue" | "orange" | "teal" | "purple";
      highlight?: number;
      appearance?: ChartAppearance;
      categories?: string[];
      series: PanelSeries[];
      select?: "point" | "series";
      filters?: PanelFilter[];
    }
  | ({ type: "slider"; bind: string } & PanelControlStyle)
  | ({ type: "number"; bind: string } & PanelControlStyle)
  | ({ type: "select"; bind: string; variant?: "dropdown" | "radio" | "segmented" } & PanelControlStyle)
  | ({ type: "toggle"; bind: string; variant?: "switch" | "checkbox" } & PanelControlStyle)
  | ({ type: "input"; bind: string; variant?: "line" | "multiline" } & PanelControlStyle)
  | ({ type: "multi"; bind: string } & PanelControlStyle)
  | ({ type: "date"; bind: string } & PanelControlStyle)
  | ({ type: "range"; bind: string } & PanelControlStyle)
  | ({ type: "button"; label: string; action: "reset" | "apply" | "submit"; variant?: "default" | "primary" | "quiet" } & PanelControlStyle);

export interface Panel {
  type: "panel";
  title: string;
  state: PanelStateDecl[];
  computed: PanelComputed[];
  layout: PanelNode;
  note?: string;
  after?: number;
  period_binding?: string;
}

/** 用户操作面板后随下一次提问上送的焦点。 */
export interface PanelFocus {
  message: number;
  block?: number;
  title: string;
  state: Record<string, PanelInputValue>;
  metrics: { label: string; text: string }[];
  selection?: { path: string; label: string };
  period?: {year: string; years?: number};
  label: string;
}

export type ReplyComponent = Panel;

export interface ChatSendResult {
  id: number;
  locate_message?: number;
  workbench?: number;
  structured?: number;
  workspace_view?: "tasks" | "background" | "history" | "resume_history" | "extend_current" | "discoveries" | "sources" | "compare_results" | "stack_results";
  workspace_history_query?: string;
  workspace_companion?: { target: import("./contentNavigation").ContentTarget; placement: "compare" | "stack" };
  workspace_scope?: {kind:"analysis" | "structured"; id:number; version:number};
  panel_change?: { value: number; revision: number; label: string; display: string };
  presentation?: { kind: "panel"; message: number; block: number; title: string };
}

export type AnswerRegion = {
  kind: "flow" | "cards" | "main" | "group" | "chapter";
  items: string[];
  source: "model" | "fallback";
  share?: number;
  tall?: boolean;
};
export type AnswerPresentation = TextStyle & { surface?: "open" | "light" | "card" };
export type SemanticUnit = {
  id: string;
  items: string[];
  importance: "primary" | "secondary" | "detail";
  role: "content" | "reading" | "heading";
};
export type SemanticRelation = {
  type: "sequence" | "comparison" | "explanation" | "evidence" | "composition" | "independent";
  source: string;
  target: string;
};
export type SemanticPage = {
  version: 1;
  source: "model" | "legacy";
  units: SemanticUnit[];
  relations: SemanticRelation[];
  readingOrder: string[];
  fragments?: Record<string, {start: number; end: number; ready: boolean}>;
};
export type AnswerPage = {
  semantic?: SemanticPage;
  presentation?: Record<string, AnswerPresentation>;
  document?: boolean;
  source: "model" | "mixed" | "fallback";
  reason: "none" | "missing" | "invalid" | "coverage";
  regions: AnswerRegion[];
  blocks: Record<string, {start:number; end:number; ready:boolean} | {index:number}>;
};
export interface ReplyContent {
  body: string;
  components: ReplyComponent[];
  answer_page?: AnswerPage;
}
export type ReplyStage = "waiting_model" | "thinking" | "generating_web" | "preview_ready" | "responding" | "reading_web" | "summarizing_web";
export interface ReplySnapshot extends ReplyContent {
  question: number;
  seq: number;
  stage?: ReplyStage;
  run?: number;
  visual_plan?: string[];
  resources?: ResourceReference[];
}

export interface WebEvidence {
  verified: number;
  unavailable: number;
  reasons: Partial<Record<"dns" | "timeout" | "denied" | "rate-limited" | "unsupported-content" | "deferred" | "other", number>>;
}

export type FigureLayoutEdits = {
  focus?: string;
  widths?: Record<string, "reading" | "wide">;
  after?: Array<{figure: string; anchor: string}>;
};

export interface ChatMessage {
  id: number;
  role: string;
  body: string;
  body_preview?: true;
  status: string;
  reply_to?: number | null;
  item: string | null;
  created: string;
  resources?: ResourceReference[];
  detail: {
    source?: string;
    classroom?: { origin: string; message: number };
    background_task?: string;
    observation?: { id: string; subject: string; type: "alert" | "recovered"; time: string };
    partial?: ReplyContent & { resources?: ResourceReference[] };
    error?: string;
    components?: ReplyComponent[];
    answer_page?: AnswerPage;
    visual_plan?: string[];
    figure_layout_edits?: FigureLayoutEdits;
    figure_gallery?: true;
    web_evidence?: WebEvidence;
    web_recheck?: string[];
    sources?: number[];
    task?: number;
    workbench?: number;
    structured?: number;
    retry_flowchart?: true;
    workspace_view?: ChatSendResult["workspace_view"];
    navigation?: "table" | "content" | "view";
    content_url?: string;
    table_panel?: {id: number; block: number; title: string};
    work_scene?: number;
    permission?: string;
    resolved?: string;
    target?: string[];
    allow?: boolean;
  };
}

export interface ResourceReference {
  inline_visual?: true;
  id: string;
  version: number;
  kind: "image" | "video" | "document" | "code" | "pdf" | "web";
  name: string;
  /** UI-only flag: an explicit escape-hatch preview stops its runtime when hidden. */
  escape_html?: boolean;
}
export interface Memory {
  id: number;
  item: string | null;
  rule: string;
  enabled: number;
  source: number;
  updated: string;
}
export interface Item {
  last_message: number | null;
  id: string;
  reason: string;
  state: string;
}
export interface Task {
  id: number;
  executor?: AcpExecutor | "";
  goal: string;
  directory: string;
  state: string;
}
export interface SurfaceAction {
  id: string;
  style: "primary" | "danger" | "quiet";
}
export interface Surface {
  id: string;
  kind: string;
  origin: string;
  message: number | null;
  run?: number;
  container: "inline" | "modal";
  payload: {
    mode?: "grant" | "status" | "revoke";
    granted?: Record<string, number>;
    choices?: string[];
    preview?: string | null;
    executor?: AcpExecutor | null;
    executor_options?: { id: string; label: string }[] | null;
    capabilities?: { id: string; label: string; description: string; version: number }[];
    tool_name?: string;
    target?: string | string[] | null;
    args?: unknown;
    item?: string;
    label?: string;
    action?: string;
    form_type?: string;
    fields?: string[];
    options?: string[];
    hint?: string;
    filled?: boolean;
    note?: string;
    state?: string;
    calls?: number;
    step?: string;
    workdir?: string;
    items?: {
      label?: string;
      state?: string;
      calls?: number;
      id?: string;
      url?: string;
    }[];
    title?: string;
    columns?: string[];
    rows?: string[][];
    truncated?: boolean;
    name?: string;
    path?: string;
    size?: number;
    reveal?: boolean;
  };
  state: string;
  outcome?: string | null;
  phase: "pending" | "settled";
  revision: number;
  actions: SurfaceAction[];
  created: string;
  decided?: string | null;
}
export interface Activity {
  run: number;
  question: number;
  seq: number;
  kind: string;
  title: string;
  state: string;
}
export interface DiscoveryItem {
  id: string;
  kind: "change" | "capability";
  title: string;
  reason: string;
  draft: string;
  evidence?: string;
  finding?: "new_discovery";
  source?: { label: string; url?: string; time?: string };
}
export interface DiscoverySnapshot {
  items: DiscoveryItem[];
}
export interface BackgroundRun {
  id: string;
  state: string;
  started: string;
  finished: string | null;
  diagnostic?: string | null;
  stage?: string | null;
  error_code?: string | null;
  delivery_state?: string | null;
  result?: string | null;
}
export interface BackgroundRepair {
  id: string;
  run: string;
  state: string;
  diagnostic?: string | null;
  error_code?: string;
  adapter?: string | null;
  attempts: number;
  applied_revision?: number | null;
  created?: string;
  finished?: string | null;
}
export interface BackgroundTask {
  id: string;
  name: string;
  source: number | null;
  due: string | null;
  last_missed?: string | null;
  state: string;
  revision: number;
  blocked: boolean;
  first_sample?: { state: string; reason: string | null } | null;
  error?: string | null;
  result_contract?: string;
  output_adapter?: string | null;
  repair?: BackgroundRepair | null;
  last_run?: Pick<BackgroundRun, "id" | "state" | "started" | "finished" | "diagnostic" | "stage" | "error_code" | "delivery_state">;
  schedule: { kind: "interval"; seconds: number } | { kind: "daily"; time: string; zone: string } |
    { kind: "once"; at: string };
  delivery: "silent" | "conversation" | "notification";
}
export interface BackgroundDetail extends BackgroundTask {
  runs: BackgroundRun[];
  repairs?: BackgroundRepair[];
  observations: {
    id: string; source: string; subject: string; time: string; disposition: string;
    facts: Record<string, string | number | boolean | null>;
    message: number | null;
  }[];
}

export interface TimelineData {
  discovery?: DiscoverySnapshot;
  streams?: ReplySnapshot[];
  workbenches?: WorkbenchSnapshot[];
  structuredAnalyses?: StructuredSnapshot[];
  older?: boolean;
  newer?: boolean;
  messages: ChatMessage[];
  memories: Memory[];
  items: Item[];
  tasks: Task[];
  surfaces?: Surface[];
  background?: BackgroundTask[];
}
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** 只从网页工具栏上的显式操作调用。失败留在原面板，不隐式跳转。 */
export async function openExternal(url: string) {
  if (mobileClient()) return openMobileLink(url);
  if (browserClient()) {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password)
      throw new Error("不支持此网页地址。");
    window.open(parsed.href, "_blank", "noopener,noreferrer");
    return;
  }
  await call("browser.open", { url });
}
