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
  models: string[];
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
export interface LinearMotion {
  type: "linear_motion";
  title: string;
  initial_velocity: number;
  acceleration: number;
  duration: number;
}
export type ReplyComponent =
  | Bar
  | LinearMotion
  | Curve
  | { type: "steps"; title: string; items: { label: string; detail: string }[] }
  | { type: "comparison"; title: string; columns: string[]; rows: string[][] };

export interface ReplyContent {
  body: string;
  components: ReplyComponent[];
}
export interface ReplySnapshot extends ReplyContent {
  question: number;
  seq: number;
}

export interface ChatMessage {
  id: number;
  role: string;
  body: string;
  status: string;
  reply_to?: number | null;
  item: string | null;
  created: string;
  reminder: number | null;
  rule: string | null;
  feedback: string | null;
  event_url: string | null;
  detail: {
    classroom?: { origin: string; message: number };
    partial?: ReplyContent;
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
  container: "inline" | "modal";
  payload: {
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
    budget?: number;
    step?: string;
    workdir?: string;
    items?: {
      label?: string;
      state?: string;
      calls?: number;
      budget?: number;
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
}
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
