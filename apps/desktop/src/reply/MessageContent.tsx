import type { ChatMessage } from "../contracts/conversation";
import type { ReplyComponent } from "../contracts/panel";
import type { ResourceReference } from "../contracts/resource";
import { preserveAnswerFormat } from "../markdownLayout";
import { memo, useCallback, useLayoutEffect, useSyncExternalStore } from "react";
import { type PeriodView } from "../panel/sharedPeriod";
import { type OpenResource } from "../Resources";
import { Content } from "./ReplyContent";
import { WebEvidenceStatus } from "./WebEvidence";
import { type ReplyStream, noSubscription } from "../StreamingReply";
import "../web-evidence.css";

const emptyParts: ReplyComponent[] = [];

type Props = {
  message: ChatMessage;
  stream: ReplyStream;
  onGrow: () => void;
  visible: boolean;
  mainWorkspace?: boolean;
  questionText?: string;
  periodView?: PeriodView;
  onPeriod?: (view: PeriodView) => void;
  resources?: ResourceReference[];
  onOpen: OpenResource;
};

export const MessageContent = memo(function MessageContent({
  message,
  stream,
  onGrow,
  visible,
  mainWorkspace,
  questionText,
  periodView,
  onPeriod,
  resources,
  onOpen,
}: Props) {
  const pending = message.status === "生成中";
  const question = message.reply_to;
  const snapshot = useSyncExternalStore(
    useCallback((notify: () => void) => pending && question != null
      ? stream.subscribe(question, notify) : noSubscription(), [pending, question, stream]),
    useCallback(
      () => (pending && question != null ? stream.read(question) : null),
      [pending, question, stream],
    ),
  );
  const parts = snapshot?.components ?? message.detail.components ?? emptyParts;
  const shownResources = snapshot?.resources ?? resources;
  const plan = mainWorkspace ? snapshot?.visual_plan ?? message.detail.visual_plan : undefined;
  const assistant = message.role === "云仪";
  const webEvidence = assistant && !pending ? message.detail.web_evidence : undefined;
  const rawBody = snapshot?.body ?? message.body;
  const answerPage = mainWorkspace ? snapshot?.answer_page ?? message.detail.answer_page : undefined;
  // Preserve the plain-text caveat for copies and non-interactive history. In
  // this view the status itself carries that meaning; component offsets stay intact.
  const body = webEvidence?.unavailable && !parts.length && !answerPage
    ? rawBody.replace(/^部分网页未读到可核对的正文；仅已读取的来源可作为证据。\n\n/, "")
    : rawBody;
  useLayoutEffect(() => {
    if (visible && pending) onGrow();
  }, [visible, pending, body, parts, plan, answerPage, shownResources, onGrow]);
  return (
    <>
      <Content
        body={body}
        parts={parts}
        plan={plan}
        answerPage={answerPage}
        figureEdits={message.detail.figure_layout_edits}
        figureGallery={message.detail.figure_gallery}
        mainWorkspace={mainWorkspace}
        preserveFormat={preserveAnswerFormat(questionText)}
        periodView={periodView}
        onPeriod={mainWorkspace ? onPeriod : undefined}
        assistant={assistant}
        pending={pending}
        unfinished={pending || message.status === "回答中断" || message.status === "已停止"}
        messageId={message.id > 0 ? message.id : undefined}
        resources={shownResources}
        onOpen={onOpen}
      />
      <WebEvidenceStatus evidence={webEvidence} messageId={message.id > 0 ? message.id : undefined} recheck={message.detail.web_recheck} />
    </>
  );
});
