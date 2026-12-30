import type { AcpExecutor } from "./provider";
import type { ReplyComponent } from "./panel";
import type { ResourceReference, ContentTarget } from "./resource";
import type { WorkbenchSnapshot, StructuredSnapshot } from "./workspace";
import type { BackgroundTask } from "./background";
import type { TextStyle } from "../design-system/textStyle";

export interface ChatSendResult {
  id: number;
  locate_message?: number;
  workbench?: number;
  structured?: number;
  workspace_view?: "tasks" | "background" | "history" | "resume_history" | "extend_current" | "discoveries" | "sources" | "compare_results" | "stack_results";
  workspace_history_query?: string;
  workspace_companion?: { target: ContentTarget; placement: "compare" | "stack" };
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
