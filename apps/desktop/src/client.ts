import validate from "virtual:yunyi-protocol";
import { invoke } from "@tauri-apps/api/core";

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
export interface SettingsData {
  providers: Provider[];
  default: { id: string; model: string } | null;
  config?: ConfigInfo[];
}
export interface Day {
  date: string;
  count: number | null;
  covered: boolean;
  items: { id: string; url: string }[];
}
export interface Chart {
  type: "bar";
  days: Day[];
}
export interface Curve {
  type: "curve";
  title: string;
  x_label: string;
  x_unit: string;
  y_label: string;
  y_unit: string;
  points: [number, number][];
}
export interface Bar {
  type: "bar";
  title: string;
  x_label: string;
  x_unit: string;
  y_label: string;
  y_unit: string;
  categories: string[];
  values: number[];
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
export interface PanelStateDecl {
  name: string;
  kind: "number" | "boolean" | "select";
  label: string;
  default: number | boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  format?: PanelFormat;
  options?: PanelOption[];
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
export interface PanelSeries {
  label: string;
  unit?: string;
  values?: number[] | PanelSequence;
  points?: [number, number][];
}
export interface PanelTimelineItem {
  label: string;
  time?: string;
  detail?: string;
}

export type PanelNode =
  | { type: "vstack"; children: PanelNode[] }
  | { type: "row"; children: PanelNode[] }
  | { type: "grid"; children: PanelNode[]; columns?: number }
  | { type: "divider" }
  | { type: "group"; title: string; children: PanelNode[] }
  | { type: "text"; text: string; tone?: "body" | "muted" | "strong" }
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
      type: "table";
      title?: string;
      columns: string[];
      rows: string[][];
      select?: "row";
    }
  | {
      type: "chart";
      kind: "line" | "bar" | "area" | "scatter" | "pie";
      title?: string;
      x: { label: string; unit?: string };
      legend?: boolean;
      stack?: boolean;
      horizontal?: boolean;
      categories?: string[];
      series: PanelSeries[];
      select?: "point" | "series";
    }
  | { type: "slider"; bind: string }
  | { type: "number"; bind: string }
  | { type: "select"; bind: string }
  | { type: "toggle"; bind: string };

export interface Panel {
  type: "panel";
  title: string;
  state: PanelStateDecl[];
  computed: PanelComputed[];
  layout: PanelNode;
  note?: string;
}

/** 用户操作面板后随下一次提问上送的焦点。 */
export interface PanelFocus {
  message: number;
  title: string;
  state: Record<string, number | boolean>;
  metrics: { label: string; text: string }[];
  selection?: { path: string; label: string };
  label: string;
}

export type ReplyComponent =
  | Bar
  | Curve
  | Panel
  | { type: "steps"; title: string; items: { label: string; detail: string }[] }
  | { type: "comparison"; title: string; columns: string[]; rows: string[][] };

export interface ReplyContent {
  body: string;
  components: ReplyComponent[];
}
export type ReplyStage = "waiting_model" | "thinking" | "generating_web" | "preview_ready" | "responding";
export interface ReplySnapshot extends ReplyContent {
  question: number;
  seq: number;
  stage?: ReplyStage;
  run?: number;
  resources?: ResourceReference[];
}

export interface ChatMessage {
  id: number;
  role: string;
  body: string;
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
    chart?: Chart;
    component?: ReplyComponent;
    components?: ReplyComponent[];
    sources?: number[];
    task?: number;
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
    executor_options?: { id: string; label: string }[] | null;
    capabilities?: { id: string; label: string; description: string; version: number }[];
    category?: "background" | "preference" | "goal" | "habit";
    rule?: string;
    scope?: string | null;
    reason?: string;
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
    type?: string;
    days?: Day[];
    name?: string;
    path?: string;
    size?: number;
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
export interface TimelineData {
  streaming?: ReplySnapshot;
  older?: boolean;
  newer?: boolean;
  messages: ChatMessage[];
  memories: Memory[];
  items: Item[];
  tasks: Task[];
  surfaces?: Surface[];
  background?: {
    id: string;
    name: string;
    source: number | null;
    due: string | null;
    state: string;
    revision: number;
    blocked: boolean;
    error?: string | null;
  }[];
}
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** 外部网页交给系统浏览器；核心不可用时退回窗口打开。 */
export async function openExternal(url: string) {
  try {
    await call("browser.open", { url });
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
