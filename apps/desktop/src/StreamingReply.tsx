import { Disclosure } from "./design-system/components/Disclosure";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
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
      return <ResourceChip resource={resource} paragraph={paragraph} onOpen={(ref) => {
        jumpToTextParagraph(ref, paragraph);
        onOpen(ref);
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

function Content({ body, parts, messageId, resources = emptyResources, onOpen, assistant, unfinished, plan }: {
  body: string;
  parts: ReplyComponent[];
  assistant: boolean;
  unfinished: boolean;
  plan?: string[];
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
  if (assistant && !visual && plan?.length) {
    const slots = new Set(plan);
    const chartSlots = plan.map(title => {
      const index = parts.findIndex(part => part.title === title);
      return <section key={title} className="reply-chart-slot" data-chart-slot={title}>
        {index >= 0 ? <Card part={parts[index]} messageId={messageId} block={index} inProgress={unfinished} />
          : <div className="reply-chart-placeholder">
            <span>{title}</span>
            <small>{unfinished ? "等待数据" : "未生成"}</small>
          </div>}
      </section>;
    });
    return <>
      {renderText(content, 0, true)}
      <div className="reply-visual-workspace" aria-label="图表工作区">{chartSlots}</div>
      {parts.map((part, index) => slots.has(part.title) ? null : <Card key={`visual-${index}`}
        part={part} messageId={messageId} block={index} inProgress={unfinished} />)}
      {others}
    </>;
  }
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
  mainWorkspace?: boolean;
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
  const body = snapshot?.body ?? message.body;
  const parts = snapshot?.components ?? message.detail.components ?? emptyParts;
  const shownResources = snapshot?.resources ?? resources;
  const plan = mainWorkspace ? snapshot?.visual_plan ?? message.detail.visual_plan : undefined;
  const assistant = message.role === "云仪";
  useLayoutEffect(() => {
    if (visible && pending) onGrow();
  }, [visible, pending, body, parts, plan, shownResources, onGrow]);
  return (
    <>
      <Content
        body={body}
        parts={parts}
        plan={plan}
        assistant={assistant}
        unfinished={pending || message.status === "回答中断" || message.status === "已停止"}
        messageId={message.id > 0 ? message.id : undefined}
        resources={shownResources}
        onOpen={onOpen}
      />
    </>
  );
});

export function replyHasContent(value?: {body?:string; components?:ReplyComponent[]; resources?:ResourceReference[]} | null) {
  return Boolean(value && (value.body?.trim() || value.components?.length || value.resources?.length));
}

// Recompute the outer layout only at the first usable frame, not on every token.
export function useReplyReady(stream:ReplyStream, question?:number, includePlan = false) {
  return useSyncExternalStore(
    useCallback((notify:()=>void)=> question === undefined ? noSubscription() : stream.subscribe(question,notify),[stream,question]),
    useCallback(()=> question !== undefined && (replyHasContent(stream.read(question))
      || includePlan && Boolean(stream.read(question)?.visual_plan?.length)),[stream,question,includePlan]),
  );
}
