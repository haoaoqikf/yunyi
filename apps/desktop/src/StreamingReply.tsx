import type { ChatMessage, ReplySnapshot, TimelineData } from "./contracts/conversation";
import type { ReplyComponent } from "./contracts/panel";
import type { ResourceReference } from "./contracts/resource";
import { preserveAnswerFormat } from "./markdownLayout";
import { memo, useCallback, useLayoutEffect, useSyncExternalStore } from "react";
import { preserveReplyBlocks } from "./replyBlocks";
import { type PeriodView } from "./panel/sharedPeriod";
import "./web-evidence.css";
import { type OpenResource } from "./Resources";
import { Content } from "./reply/ReplyContent";
import { WebEvidenceStatus } from "./reply/WebEvidence";

// 流事件只唤醒正在回答的消息，历史页可以包含很长的实验原文。
export class ReplyStream {
  private listeners = new Map<number, Set<() => void>>();
  private latest = new Map<number, ReplySnapshot>();
  private observedAt = new Map<number, number>();
  private sequences = new Map<number, number>();
  private settled = new Map<number, string>();
  revision = 0;

  subscribe(question: number, notify: () => void) {
    const listeners = this.listeners.get(question) ?? new Set<() => void>();
    listeners.add(notify);
    this.listeners.set(question, listeners);
    return () => {
      listeners.delete(notify);
      if (!listeners.size) this.listeners.delete(question);
    };
  }
  private changed(question: number) {
    this.listeners.get(question)?.forEach(notify => notify());
  }
  read(question: number) {
    return this.latest.get(question) ?? null;
  }
  receive(snapshot: ReplySnapshot) {
    if (snapshot.seq <= (this.sequences.get(snapshot.question) ?? -1)) return;
    const status = this.settled.get(snapshot.question);
    if (status) {
      const retry = status === "失败" && !snapshot.body && !snapshot.components.length;
      if (!retry) return;
      this.settled.delete(snapshot.question);
    }
    this.observedAt.set(snapshot.question, ++this.revision);
    this.sequences.set(snapshot.question, snapshot.seq);
    const previous = this.latest.get(snapshot.question);
    const plan = snapshot.visual_plan;
    this.latest.set(snapshot.question, previous ? {
      ...snapshot,
      components: preserveReplyBlocks(previous.components,snapshot.components)!,
      resources: preserveReplyBlocks(previous.resources,snapshot.resources),
      visual_plan: plan && previous.visual_plan?.length === plan.length &&
        plan.every((slot,index)=>slot===previous.visual_plan![index]) ? previous.visual_plan : plan,
    } : snapshot);
    this.changed(snapshot.question);
  }
  reconcile(data: TimelineData, requestedAt: number) {
    const active = new Set((data.streams ?? []).map(frame => frame.question));
    const newerEvent = (question: number) => (this.observedAt.get(question) ?? 0) > requestedAt;
    const finish = (question: number, status: string) => {
      if (newerEvent(question) || active.has(question)) return;
      this.settled.set(question, status);
      if (this.latest.delete(question)) this.changed(question);
      this.observedAt.delete(question);
    };
    for (const message of data.messages) {
      if (message.role === "用户") {
        if (message.status === "发送中") this.settled.delete(message.id);
        else finish(message.id, message.status);
      } else if (message.reply_to != null) {
        finish(message.reply_to, "完成");
      }
    }
    for (const frame of data.streams ?? []) {
      if (newerEvent(frame.question)) continue;
      this.settled.delete(frame.question);
      this.receive(frame);
    }
  }
  reset() {
    const questions = [...this.latest.keys()];
    this.latest.clear();
    this.observedAt.clear();
    this.sequences.clear();
    this.settled.clear();
    this.revision++;
    questions.forEach(question => this.changed(question));
  }
}

export function withPendingReplies(messages: ChatMessage[]) {
  const questions = new Set(messages.filter(message => message.role === "用户").map(message => message.id));
  const byQuestion = new Map<number, ChatMessage[]>();
  for (const message of messages) {
    if (message.role !== "云仪" || message.reply_to == null || !questions.has(message.reply_to)) continue;
    const replies = byQuestion.get(message.reply_to) ?? [];
    replies.push(message);
    byQuestion.set(message.reply_to, replies);
  }
  return messages.flatMap((m) => {
    // 最终回答按原提问定位，完成顺序不能把另一条回答挪到错误位置。
    if (m.role === "云仪" && m.reply_to != null && questions.has(m.reply_to)) return [];
    if (m.role !== "用户") return [m];
    const finished = byQuestion.get(m.id);
    if (finished?.length) return [m, ...finished];
    const partial = m.detail.partial;
    if (!(m.status === "发送中" || m.status === "已取消" || (m.status === "失败" && partial))) return [m];
    const reply: ChatMessage = {
      id: -m.id,
      reply_to: m.id,
      role: "云仪",
      created: m.created,
      item: m.item,
      status: m.status === "发送中" ? "生成中" : (partial ? "回答中断" : "已停止"),
      body: partial?.body ?? "",
      resources: partial?.resources,
      detail: { components: partial?.components, answer_page: partial?.answer_page },
    };
    return [m, reply];
  });
}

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

const noSubscription = () => () => {};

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

export function replyHasContent(value?: {body?:string; components?:ReplyComponent[]; resources?:ResourceReference[]} | null) {
  return Boolean(value && (value.body?.replace(/^<!-- yunyi-report -->/, "").trim()
    || (!value.body?.startsWith("<!-- yunyi-report -->") && value.components?.length) || value.resources?.length));
}

// Recompute the outer layout only at the first usable frame, not on every token.
export function useReplyReady(stream:ReplyStream, question?:number, includePlan = false) {
  return useSyncExternalStore(
    useCallback((notify:()=>void)=> question === undefined ? noSubscription() : stream.subscribe(question,notify),[stream,question]),
    useCallback(()=> question !== undefined && (replyHasContent(stream.read(question))
      || includePlan && Boolean(stream.read(question)?.visual_plan?.length)),[stream,question,includePlan]),
  );
}
