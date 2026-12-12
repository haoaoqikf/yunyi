import { Disclosure } from "./design-system/components/Disclosure";
import { FeedbackLabel, ProgressPulse } from "./design-system/SurfaceMotion";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ReplyCard } from "./ReplyCard";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";
import remend from "remend";
import type {
  ChatMessage,
  ReplyComponent,
  ReplySnapshot,
  ResourceReference,
  TimelineData,
} from "./client";
import { allowUrl, findResource, parseResourceHref } from "./resource";
import { InlineVideo, MessageResources, ResourceImage, ResourceChip, VisualReply, uniqueResourceLinks, type OpenResource } from "./Resources";
import { jumpToTextParagraph } from "./viewState";
import { WebLink } from "./webLink";
import { splitReplyBlocks } from "./openui/splitReplyBlocks";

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
    this.latest.set(snapshot.question, snapshot);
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
      detail: { components: partial?.components },
    };
    return [m, reply];
  });
}

const emptyParts: ReplyComponent[] = [];
const emptyResources: ResourceReference[] = [];
const Card = memo(ReplyCard);
const markdownPlugins = [remarkGfm, remarkCjkFriendly];
type ReplyMarkdownValue = {
  source: string;
  resources: ResourceReference[];
  onOpen: OpenResource;
  unfinished: boolean;
};
const ReplyMarkdownContext = createContext<ReplyMarkdownValue | null>(null);
const components: Components = {
  a: function ReplyLink({ node, href, children, ...link }) {
    const { resources, onOpen, source, unfinished } = useContext(ReplyMarkdownContext)!;
    // GFM 会把还未写完的裸地址当链接。等尾部多一个分隔符或整条回复结束。
    const offset = node?.position?.start.offset;
    if (unfinished && href && offset != null && node?.position?.end.offset === source.length
      && !/^[\[<]/.test(source.slice(offset))) return <span>{children}</span>;
    const resource = findResource(resources, href ?? "");
    const paragraph = href ? parseResourceHref(href)?.paragraph : undefined;
    if (resource && paragraph && resource.kind === "document" && /\.txt$/i.test(resource.name)) {
      return <ResourceChip resource={resource} paragraph={paragraph} onOpen={(ref, view) => {
        jumpToTextParagraph(ref, paragraph);
        onOpen(ref, view);
      }} />;
    }
    if (resource && !paragraph) return resource.kind === "image"
      ? <ResourceImage resource={resource} alt={resource.name} onOpen={onOpen} />
      : <ResourceChip resource={resource} onOpen={onOpen} />;
    if (!href || href.startsWith("resource:")) {
      // 未登记的资源不会交给系统浏览器。
      return <span className="resource-missing">{children}</span>;
    }
    return <WebLink {...link} href={href}>{children}</WebLink>;
  },
  img: function ReplyImage({ node: _node, src, alt }) {
    const { resources, onOpen } = useContext(ReplyMarkdownContext)!;
    const resource = !parseResourceHref(src ?? "")?.paragraph ? findResource(resources, src ?? "") : null;
    if (!resource) return <span className="resource-missing">{alt || "外部图片不可显示"}</span>;
    if (resource.kind === "video") return <InlineVideo resource={resource} onOpen={onOpen} />;
    if (resource.kind === "image") return <ResourceImage resource={resource} alt={alt || resource.name} onOpen={onOpen} />;
    return <ResourceChip resource={resource} onOpen={onOpen} />;
  },
  table: ({ node: _node, ...table }) => <div className="table-scroll"><table {...table} /></div>,
};

const ReplyText = memo(function ReplyText({ text, formatted, unfinished = false, resources, onOpen }: {
  text: string;
  formatted: boolean;
  unfinished?: boolean;
  resources: ResourceReference[];
  onOpen: OpenResource;
}) {
  // 补全只用于当前尾段的显示，不改正文、资源锚点或历史。截断的链接不产生可操作地址。
  const source = useMemo(() => unfinished
    ? remend(text, { linkMode: "text-only", katex: false })
    : text, [text, unfinished]);
  const context = useMemo(() => ({ source, onOpen, resources, unfinished }), [source, onOpen, resources, unfinished]);
  return (
    <div className={formatted ? "body markdown" : "body"} data-message-copy-body>
      {formatted ? (
        <ReplyMarkdownContext.Provider value={context}>
          <Markdown skipHtml urlTransform={allowUrl} remarkPlugins={markdownPlugins} components={components}>
            {source}
          </Markdown>
        </ReplyMarkdownContext.Provider>
      ) : text}
    </div>
  );
});

function Content({ body, parts, messageId, resources = emptyResources, onOpen, assistant, unfinished }: {
  body: string;
  parts: ReplyComponent[];
  assistant: boolean;
  unfinished: boolean;
  messageId?: number;
  resources?: ResourceReference[];
  onOpen: OpenResource;
}) {
  const visual = resources.find(({ kind, inline_visual }) => kind === "web" && inline_visual);
  const clean = (text: string) => assistant ? uniqueResourceLinks(text, visual) : text;
  const content = clean(body);
  const others = assistant && (
    <MessageResources resources={resources} body={content} onOpen={onOpen} featured={visual} assistant />
  );
  const renderText = (text: string, index: number, isTail = false) => {
    if (!assistant) return <ReplyText key={`text-${index}`} text={text} formatted={false}
      resources={resources} onOpen={onOpen} />;
    return splitReplyBlocks(text).map((block, partIndex, blocks) => {
      const key = `text-${index}-${partIndex}`;
      if (block.kind === "openui") return null; // 旧展示块不解析、不显示原始协议。
      return block.value.trim() ? <ReplyText key={key} text={block.value} formatted
        unfinished={isTail && unfinished && partIndex === blocks.length - 1} resources={resources} onOpen={onOpen} /> : null;
    });
  };
  let cursor = 0;
  const points = parts.some((part) => part.after !== undefined) ? Array.from(body) : [];
  const mixed = parts.flatMap((part, index) => {
    const end = part.after ?? (points.length || Array.from(body).length);
    const text = points.length ? points.slice(cursor, end).join("") : index === 0 ? body : "";
    cursor = Math.max(cursor, end);
    return [
      renderText(clean(text), index),
      <Card key={`visual-${index}`} part={part} messageId={messageId} block={index} inProgress={unfinished} />,
    ];
  });
  const tail = parts.length === 0 ? content : clean(points.slice(cursor).join(""));
  if (tail.trim()) mixed.push(renderText(tail, parts.length, true));

  if (visual && assistant) {
    const href = `resource:${visual.id}/${visual.version}`;
    return (
      <>
        <VisualReply key={href} resource={visual} onOpen={onOpen} />
        {(content.trim() || parts.length > 0) && (
          <Disclosure className="visual-notes" label={<>查看说明</>}>
            {mixed}
          </Disclosure>
        )}
        {others}
      </>
    );
  }
  return <>{mixed}{others}</>;
}

type Props = {
  message: ChatMessage;
  stream: ReplyStream;
  onGrow: () => void;
  visible: boolean;
  resources?: ResourceReference[];
  onOpen: OpenResource;
  onStop?: (question: number) => Promise<void>;
  showStopImmediately?: boolean;
};

const noSubscription = () => () => {};
export const MessageContent = memo(function MessageContent({
  message,
  stream,
  onGrow,
  visible,
  resources,
  onOpen,
  onStop,
  showStopImmediately,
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
  const body = snapshot?.body ?? message.body;
  const parts = snapshot?.components ?? message.detail.components ?? emptyParts;
  const shownResources = snapshot?.resources ?? resources;
  const assistant = message.role === "云仪";
  useLayoutEffect(() => {
    if (visible && pending) onGrow();
  }, [visible, pending, body, parts, shownResources, onGrow]);
  return (
    <>
      <Content
        body={body}
        parts={parts}
        assistant={assistant}
        unfinished={pending || message.status === "回答中断" || message.status === "已停止"}
        messageId={message.id > 0 ? message.id : undefined}
        resources={shownResources}
        onOpen={onOpen}
      />
      {pending && (
        <ReplyProgress
          snapshot={snapshot}
          hasContent={Boolean(body.trim() || parts.length || shownResources?.length)}
          question={question}
          onStop={onStop}
          showStopImmediately={showStopImmediately}
        />
      )}
    </>
  );
});

const progressLabel: Record<NonNullable<ReplySnapshot["stage"]>, string> = {
  waiting_model: "等待模型响应",
  thinking: "正在思考",
  generating_web: "正在生成网页",
  preview_ready: "预览已保存",
  responding: "正在回答",
};

function ReplyProgress({ snapshot, hasContent, question, onStop, showStopImmediately }: {
  snapshot: ReplySnapshot | null;
  hasContent: boolean;
  question?: number | null;
  onStop: Props["onStop"];
  showStopImmediately?: boolean;
}) {
  const started = useRef(Date.now());
  const lastUpdate = useRef(started.current);
  const [now, setNow] = useState(started.current);
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    lastUpdate.current = Date.now();
    setNow(lastUpdate.current);
  }, [snapshot]);
  useEffect(() => {
    const initial = window.setTimeout(() => setNow(Date.now()), 700);
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, []);

  const elapsed = now - started.current;
  const silence = now - lastUpdate.current;
  const stalled = silence >= 15_000;
  const stage = snapshot?.stage ?? "waiting_model";
  const showLabel = stalled || !hasContent || stage === "generating_web" || stage === "thinking";
  if (hasContent && elapsed < 700 && !showStopImmediately && !showLabel) return null;
  if (!showLabel && (question == null || !onStop)) return null;
  async function stop(question: number) {
    setStopping(true);
    try {
      await onStop?.(question);
    } finally {
      setStopping(false);
    }
  }
  return (
    <div className="reply-progress">
      {showLabel && (
        <span className="reply-progress-label" role="status">
          {!stalled && <ProgressPulse />}
          <FeedbackLabel value={stalled ? "暂未收到新内容" : progressLabel[stage]} />
        </span>
      )}
      {stalled && <span>· 已等待 {Math.floor(silence / 1_000)} 秒</span>}
      {question != null && onStop && (
        <button className="quiet" type="button" disabled={stopping} onClick={() => void stop(question)}>
          {stopping ? "正在停止" : "停止回答"}
        </button>
      )}
    </div>
  );
}
