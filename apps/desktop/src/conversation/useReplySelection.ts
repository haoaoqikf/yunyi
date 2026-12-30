import { foregroundQuestion, readingMessages, type SubmittedIntent } from "../intentPresentation";
import { presentableReply } from "../CommandStatus";
import { useMemo } from "react";
import { toolLabel } from "../runLabels";
import { indexSurfaces, requiresDecision } from "../surfaceState";
import { useReplyReady, withPendingReplies } from "../StreamingReply";
import type { useConversationSession } from "./useConversationSession";

export function useReplySelection({
  session, submittedIntent, relatedReading, transcript, suppressedReplies, showCommand,
}: {
  session: Pick<ReturnType<typeof useConversationSession>, "data" | "stream">;
  submittedIntent?: SubmittedIntent;
  relatedReading?: number;
  transcript: boolean;
  suppressedReplies: React.RefObject<Set<number>>;
  showCommand: boolean;
}) {
  const { data, stream } = session;
  const byMessage = useMemo(() => indexSurfaces(data.surfaces ?? []), [data.surfaces]);
  const messages = useMemo(() => withPendingReplies(data.messages), [data.messages]);
  const foreground = foregroundQuestion(messages, submittedIntent);
  const candidate = submittedIntent
    ? (foreground && foreground.id > submittedIntent.after ? foreground : undefined)
    : foreground;
  const answerByQuestion = useMemo(() => new Map(messages.flatMap((m) =>
    m.role === "云仪" && m.reply_to != null ? [[m.reply_to, m] as const] : [])), [messages]);
  const resultCandidate = candidate && answerByQuestion.get(candidate.id);
  const hasLiveResult = useReplyReady(stream,candidate?.id);
  const liveFrame = useReplyReady(stream,candidate?.id,true);
  const hasLiveFrame = liveFrame && Boolean(candidate && !suppressedReplies.current.has(candidate.id));
  const displayCandidate = presentableReply(resultCandidate) || (hasLiveResult && Boolean(candidate && !suppressedReplies.current.has(candidate.id)));
  const reading = useMemo(() => {
    if (transcript) return messages;
    if (!candidate || displayCandidate || hasLiveFrame || (candidate.status !== "发送中" && candidate.status !== "已取消")) {
      return readingMessages(messages, relatedReading, submittedIntent);
    }
    const previous = submittedIntent?.previous ?? [...messages].reverse().find(message =>
      message.role === "云仪" && message.reply_to != null && message.reply_to < candidate.id && presentableReply(message))?.reply_to;
    const kept = previous ? readingMessages(messages,relatedReading,{text:"",after:candidate.id,previous}) : [];
    // A waiting approval must still be available, without inserting an empty reply.
    return [...kept,candidate];
  }, [messages, transcript, relatedReading, submittedIntent,candidate,displayCandidate,hasLiveFrame]);
  function activeStep(question?: number | null) {
    if (question == null) return undefined;
    const active = byMessage.get(question)?.find(surface => surface.kind === "run"
      && surface.payload.state === "执行中");
    return active?.payload.step ? toolLabel(active.payload.step) : undefined;
  }
  const activeCommands = [...new Set([
    ...(data.streams ?? []).map(frame=>frame.question),
    ...data.messages.filter(message=>message.role==="用户" && message.status==="发送中").map(message=>message.id),
  ])].filter(id=>!data.messages.some(message=>message.id===id && message.status!=="发送中"));
  const foregroundWaiting = foreground?.status === "等待授权" || Boolean(foreground
    && byMessage.get(foreground.id)?.some(requiresDecision));
  const activeCommand = !showCommand ? undefined
    : candidate && activeCommands.includes(candidate.id) ? candidate.id
    : activeCommands.length === 1 ? activeCommands[0] : undefined;
  const backgroundHandoff = submittedIntent && candidate && resultCandidate?.status === "完成" && resultCandidate.detail.background_task
    ? candidate.id+":"+resultCandidate.detail.background_task : undefined;
  return {
    messages, byMessage, reading, candidate, answerByQuestion, hasLiveResult, hasLiveFrame, displayCandidate,
    foregroundWaiting, activeCommand, activeStep: activeStep(activeCommand), commandCount: activeCommands.length, backgroundHandoff,
  };
}
