import { foregroundQuestion, newerSharedQuestion, type SubmittedIntent } from "../intentPresentation";
import { useEffect, useRef, useState } from "react";
import { workspaceTaskKey } from "../workspaceTask";
import { useReplySelection } from "./useReplySelection";
import type { MessageComposer } from "../composer/useMessageComposer";
import type { WorkspaceState } from "../workspace/useWorkspaceState";

export function useConversationReading(workspace: WorkspaceState, draft: MessageComposer) {
  const {
    session, contentHost, transcript, panel, utility, focusedPreview, analysisView,
    setPausedScene, setAnalysisView, followTail, setStandby, analysis: { rootWorkspace },
  } = workspace;
  const { modals, pageEnd } = session;
  const { latestSubmission, sendingQuestion } = draft;
  const { isPresentationCurrent } = contentHost;
  const [retainUntilResult, setRetainUntilResult] = useState<{ticket:number; submission:number}>();
  const suppressedReplies = useRef(new Set<number>());
  const [relatedReading, setRelatedReading] = useState<number>();
  const [submittedIntent, setSubmittedIntent] = useState<SubmittedIntent>();
  const [tableFollow, setTableFollow] = useState<{key: string; text: string; after: number; question?: number}>();
  const [workspaceFollow, setWorkspaceFollow] = useState<{key: string; after: number}>();
  const selection = useReplySelection({
    session, submittedIntent, relatedReading, transcript, suppressedReplies,
    showCommand: utility?.kind !== "execution" && utility?.kind !== "tasks",
  });
  const { messages, candidate, displayCandidate, answerByQuestion } = selection;
  const sharedQuestion = newerSharedQuestion(messages, submittedIntent);
  // An explicitly browsed scene stays put. Only the idle, current reading
  // surface follows another client's new question, without altering drafts.
  const sharedReady = !!sharedQuestion && !sendingQuestion && !utility && !focusedPreview
    && !transcript && !analysisView && panel === "对话" && !rootWorkspace
    && !modals.length && pageEnd.current === null;
  useEffect(() => {
    if (!sharedReady || !followTail.current || relatedReading !== undefined) return;
    setSubmittedIntent(undefined);
    setStandby(false);
  }, [sharedReady, sharedQuestion?.id, relatedReading]);
  useEffect(()=>{
    if (!retainUntilResult || !candidate || !displayCandidate) return;
    if (retainUntilResult.submission !== latestSubmission.current || !isPresentationCurrent(retainUntilResult.ticket)
        || suppressedReplies.current.has(candidate.id)) return;
    // Keep special presentation decisions in control of their own approved layouts.
    if (candidate.status === "已取消" || candidate.status === "失败" || !focusedPreview) return;
    contentHost.pausePreview();
    setPausedScene("preview");
    if (analysisView) setAnalysisView(false);
    setRetainUntilResult(undefined);
  },[retainUntilResult,candidate,displayCandidate,isPresentationCurrent,focusedPreview,contentHost,analysisView]);

  function showLatestAnswer() {
    setSubmittedIntent(undefined);
    setRelatedReading(undefined);
    setStandby(false);
    followTail.current = true;
  }

  const view = contentHost.session?.view;
  const activeTable = view?.kind === "resource" && /\.(csv|xlsx)$/i.test(view.resource.name)
    ? {key: view.key, resource: view.resource} : undefined;
  const followQuestion = rootWorkspace && workspaceFollow?.key === workspaceTaskKey({
    kind: rootWorkspace.kind, id: rootWorkspace.snapshot.id,
  }) ? foregroundQuestion(messages, submittedIntent) : undefined;
  const showFollowQuestion = followQuestion && followQuestion.id > (workspaceFollow?.after ?? 0) ? followQuestion : undefined;
  const followAnswer = showFollowQuestion && answerByQuestion.get(showFollowQuestion.id);
  const localAnalysisReply = followAnswer && Boolean(followAnswer.detail.structured || followAnswer.detail.workbench);
  const tableQuestion = tableFollow && tableFollow.key === activeTable?.key
    ? messages.find(message => message.role === "用户" && message.id > tableFollow.after && (tableFollow.question === undefined
      ? !message.body_preview && message.body === tableFollow.text : message.id === tableFollow.question))
    : undefined;
  const tableAnswer = tableQuestion && answerByQuestion.get(tableQuestion.id);

  return {
    selection, activeTable, sharedReady, showLatestAnswer, suppressedReplies, setRetainUntilResult,
    submittedIntent, setSubmittedIntent, relatedReading, setRelatedReading, setTableFollow, setWorkspaceFollow,
    showFollowQuestion, followAnswer, localAnalysisReply, tableQuestion, tableAnswer,
  };
}

export type ConversationReading = ReturnType<typeof useConversationReading>;
