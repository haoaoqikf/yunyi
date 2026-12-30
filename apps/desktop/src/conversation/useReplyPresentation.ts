import type { ChatSendResult, TimelineData } from "../contracts/conversation";
import { decidePresentation, foregroundQuestion, sameWorkspaceScope } from "../intentPresentation";
import { presentableReply } from "../CommandStatus";
import { useLayoutEffect, useRef } from "react";
import { call } from "../client";
import { requiresDecision } from "../surfaceState";
import type { MessageComposer } from "../composer/useMessageComposer";
import type { WorkspaceState } from "../workspace/useWorkspaceState";
import type { WorkspaceNavigation } from "../workspace/useWorkspaceNavigation";
import type { ConversationReading } from "./useConversationReading";
import type { ContentNavigation } from "../workspace/useContentNavigation";

type ReplyPresentation = {
  ticket: number;
  selectedStructured?: number;
  selectedTask?: number;
  canPresent: () => boolean;
};

export function useReplyPresentation(
  workspace: WorkspaceState, navigation: WorkspaceNavigation, replies: ConversationReading,
  placeContent: ContentNavigation["placeContent"], setNotice: MessageComposer["setNotice"],
) {
  const {
    panel, utility, focusedPreview, transcript, decisionPending,
    session: { data, refresh, pageEnd }, contentHost: { presentPanel },
    analysis: { rootWorkspace, arrangeResults, setTaskSourceVisible },
  } = workspace;
  const { locate, showDiscoveries, openUtility, openBackground, openHistory, startAnalysis } = navigation;
  const { submittedIntent, relatedReading, setRelatedReading, suppressedReplies, setWorkspaceFollow } = replies;
  const visibleWorkspace = useRef<ChatSendResult["workspace_scope"]>(undefined);
  useLayoutEffect(() => {
    visibleWorkspace.current = rootWorkspace && !utility && !focusedPreview && !transcript && !decisionPending
      && panel === "对话" ? {kind:rootWorkspace.kind, id:rootWorkspace.snapshot.id, version:rootWorkspace.snapshot.version}
      : undefined;
  }, [rootWorkspace, utility, focusedPreview, transcript, decisionPending, panel]);

  function presentUtility(
    intent: Extract<ReturnType<typeof decidePresentation>, { kind: "utility" }>,
    snapshot: TimelineData | undefined, question: number,
  ) {
    if (!snapshot || snapshot.newer || !snapshot.messages.some(message => message.role === "用户" && message.id === question)
        || (snapshot.surfaces ?? []).some(requiresDecision)) return;
    setRelatedReading(relatedReading);
    if (intent.view === "tasks") openUtility({ kind: "tasks" });
    else if (intent.view === "background") openBackground();
    else if (intent.view === "discoveries") showDiscoveries();
    else if (intent.view === "history" || intent.view === "resume_history") {
      openHistory(intent.query, false, intent.view === "resume_history" ? "resume" : "inspect");
    } else if (rootWorkspace) {
      const matchesVersion = rootWorkspace.kind === "structured"
        ? snapshot.structuredAnalyses?.some(item => item.id === rootWorkspace.snapshot.id
          && item.version === rootWorkspace.snapshot.version)
        : snapshot.workbenches?.some(item => item.id === rootWorkspace.snapshot.id
          && item.version === rootWorkspace.snapshot.version);
      if (!matchesVersion) return;
      setTaskSourceVisible(true);
    } else setNotice("当前没有可展示的工作台数据。");
  }

  return async function presentReply(result: ChatSendResult, context: ReplyPresentation) {
    const { ticket, selectedStructured, selectedTask, canPresent } = context;
    const intent = decidePresentation(result, { structured: selectedStructured, analysis: selectedTask });
    const companion = result.workspace_companion;
    const presentCompanion = () => {
      if (companion && (companion.placement === "compare" || companion.placement === "stack")) {
        placeContent(companion.target, companion.placement, true);
      }
    };
    if (intent.kind === "extend" && canPresent()) {
      const previous = foregroundQuestion(data.messages, submittedIntent);
      const reply = [...data.messages].reverse().find(message => message.role === "云仪"
        && message.reply_to === previous?.id && presentableReply(message));
      if (reply) setRelatedReading(reply.id);
    }
    if (intent.kind === "composition") {
      if (canPresent() && sameWorkspaceScope(visibleWorkspace.current, intent.scope)) {
        arrangeResults(intent.arrangement);
      }
      // Layout does not change business data; the reply's regular events
      // already refresh it. Avoid a full timeline request on this hot path.
      return;
    }
    if (intent.kind === "workspace" && canPresent()) {
      // Do not take down a usable workbench just to show an empty new one.
      await refresh();
      if (!canPresent() || suppressedReplies.current.has(result.id)) return;
      workspace.setTranscript(false);
      setWorkspaceFollow(undefined);
      startAnalysis(intent.task);
      presentCompanion();
      return;
    }
    // A simultaneous stream/Surface event can supersede refresh without
    // superseding this explicit user intent. Resolve its authoritative
    // target once without republishing the timeline or overwriting a newer view.
    const refreshed = await refresh();
    const snapshot = refreshed ?? (canPresent() && (intent.kind === "panel" || intent.kind === "utility" || companion)
      ? await call<TimelineData>("timeline", {at:pageEnd.current, compact: true}) : undefined);
    if (!canPresent() || suppressedReplies.current.has(result.id)) return;
    if (intent.kind === "locate") {
      locate(intent.id);
    } else if (intent.kind === "utility") {
      presentUtility(intent, snapshot, result.id);
    } else if (companion) {
      // The verified target is independent of the answer's text/inline chart.
      // Keep the host position without opening a second standalone page.
      const completed = snapshot?.messages.some(message => message.reply_to === result.id && message.role === "云仪" && message.status === "完成");
      if (completed && !snapshot?.newer && !(snapshot?.surfaces ?? []).some(requiresDecision)) presentCompanion();
    } else if (intent.kind === "panel") {
      if (snapshot) presentPanel(ticket, result, snapshot);
    }
  };
}
