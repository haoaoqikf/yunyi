import type { DiagramNode } from "./diagram";
import type { ContentIconName } from "../design-system/icons/ContentIcon";
import type { TextStyle, TextTone } from "../design-system/textStyle";
import type { ChartAppearance } from "../design-system/charts/chartAppearance";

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
