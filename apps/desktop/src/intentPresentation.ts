import type { ChatMessage, ChatSendResult } from "./contracts/conversation";
import type { Placement } from "./contentNavigation";

export function latestQuestion(messages: ChatMessage[], after = 0, includeNavigation = true) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.id > after && message.role === "用户" && (includeNavigation || !message.detail.navigation)) return message;
  }
  return undefined;
}

// Both reading and transcript use the same message renderer and records.
// Bound the live reading scene to the current turn and independently streaming turns.
export type SubmittedIntent = { text: string; after: number; previous?: number; question?: number };

export function foregroundQuestion(messages: ChatMessage[], submitted?: SubmittedIntent) {
  if (!submitted) return latestQuestion(messages, 0, false);
  return messages.find(m => m.role === "用户" && m.id > submitted.after && !m.detail.navigation
    && (submitted.question === undefined ? !m.body_preview && m.body === submitted.text : m.id === submitted.question))
    ?? messages.find(m => m.role === "用户" && m.id === submitted.previous);
}

// A settled locally submitted turn must not pin an idle client's canvas
// forever when another client submits a newer ordinary question.
export function newerSharedQuestion(messages: ChatMessage[], intent?: SubmittedIntent) {
  if (intent?.question === undefined) return undefined;
  const own = messages.find(m => m.id === intent.question && m.role === "用户");
  if (!own || !["完成", "失败", "已取消"].includes(own.status)) return undefined;
  const latest = latestQuestion(messages, 0, false);
  return latest && latest.id > own.id ? latest : undefined;
}

export function readingMessages(messages: ChatMessage[], contextMessage?: number, intent?: SubmittedIntent) {
  const latest = foregroundQuestion(messages, intent);
  if (!latest) return messages.filter(message => message.role !== "用户" && !message.detail.workspace_view).slice(-1);
  const ids = new Set([latest.id]);
  if (contextMessage !== undefined) {
    const associated = messages.find(message => message.id === contextMessage);
    if (associated) ids.add(associated.reply_to ?? associated.id);
  }
  return messages.filter(message => ids.has(message.reply_to ?? message.id)
    || (message.role !== "用户" && message.reply_to == null && message.id > latest.id));
}

export function decidePresentation(result: ChatSendResult, current: { structured?: number; analysis?: number }) {
  if (result.locate_message !== undefined) return { kind: "locate", id: result.locate_message } as const;
  if (result.workspace_view === "compare_results" || result.workspace_view === "stack_results")
    return { kind: "composition", scope: result.workspace_scope, arrangement: result.workspace_view === "compare_results" ? "compare" : "flow" } as const;
  if (result.workspace_view === "extend_current") return { kind: "extend" } as const;
  if (result.workspace_view) return { kind: "utility", view: result.workspace_view, query: result.workspace_history_query ?? "" } as const;
  if (result.presentation) return { kind: "panel" } as const;
  if (result.structured && result.structured !== current.structured)
    return { kind: "workspace", task: { kind: "structured", id: result.structured } } as const;
  if (result.workbench && result.workbench !== current.analysis)
    return { kind: "workspace", task: { kind: "analysis", id: result.workbench } } as const;
  // Applied changes and ordinary answers are in-place by default.
  return { kind: "keep" } as const;
}

export function sameWorkspaceScope(current: ChatSendResult["workspace_scope"], suggestion: ChatSendResult["workspace_scope"]) {
  return Boolean(current && suggestion && current.kind === suggestion.kind
    && current.id === suggestion.id && current.version === suggestion.version);
}


// One viewport policy for reading, analysis, task and utility content. Layout
// controls visibility, never the lifetime or identity of a component.
export function projectWorkspace(input: {
  base: "reading" | "workspace" | "utility" | "standby";
  hasContent: boolean; preview: boolean; placement: Placement;
  width: number; height: number; pane: "content" | "preview";
}) {
  const joined = input.preview && input.hasContent && (input.placement === "compare" || input.placement === "stack");
  const compactPair = joined && (input.width < 900 || input.placement === "stack" && input.height < 600);
  const baseVisible = !input.preview || joined && (!compactPair || input.pane === "content");
  const previewVisible = input.preview && (!compactPair || input.pane === "preview");
  return { joined, compactPair, baseVisible, previewVisible, readingVisible:baseVisible && input.base === "reading",
    expanded:input.preview || input.base === "workspace" || input.base === "utility" };
}
