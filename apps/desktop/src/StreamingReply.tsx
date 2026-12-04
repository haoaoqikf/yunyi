import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ReplyCard } from "./ReplyCard";
const Markdown = lazy(() => import("react-markdown"));
import type {
  ChatMessage,
  ReplyComponent,
  ReplySnapshot,
  ResourceReference,
  TimelineData,
} from "./client";
import { allowUrl, findResource } from "./resource";
import { InlineVideo, MessageResources, ResourceImage, ResourceChip, VisualReply, uniqueResourceLinks, hideAttachedResourceLinks, type OpenResource } from "./Resources";
import { openExternal } from "./client";

// 流事件只唤醒正在回答的消息，历史页可以包含很长的实验原文。
export class ReplyStream {
  private listeners = new Set<() => void>();
  private latest: ReplySnapshot | null = null;
  private settled = new Map<number, string>();
  seq = -1;

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  private changed() {
    this.listeners.forEach((notify) => notify());
  }
  read(question: number) {
    return this.latest?.question === question ? this.latest : null;
  }
  receive(snapshot: ReplySnapshot) {
    if (snapshot.seq <= this.seq) return;
    this.seq = snapshot.seq;
    const status = this.settled.get(snapshot.question);
    if (status) {
      const retry =
        status === "失败" && !snapshot.body && !snapshot.components.length;
      if (!retry) return;
      this.settled.delete(snapshot.question);
    }
    this.latest = snapshot;
    this.changed();
  }
  reconcile(data: TimelineData, seqAtRequest: number) {
    this.settled.clear();
    for (const message of data.messages) {
      if (this.latest?.question === message.id && this.seq > seqAtRequest)
        continue;
      if (message.role === "用户" && message.status !== "发送中")
        this.settled.set(message.id, message.status);
      if (message.reply_to != null) this.settled.set(message.reply_to, "完成");
    }
    if (data.streaming) {
      if (data.streaming.seq === this.seq && !this.latest) {
        this.latest = data.streaming;
        this.changed();
      } else {
        this.receive(data.streaming);
      }
    } else if (this.latest && this.seq <= seqAtRequest) {
      this.latest = null;
      this.changed();
    }
  }
  reset() {
    this.latest = null;
    this.settled.clear();
    this.seq = -1;
    this.changed();
  }
}

export function withPendingReplies(messages: ChatMessage[]) {
  const answered = new Set(messages.map((m) => m.reply_to));
  return messages.flatMap((m) => {
    const partial = m.detail.partial;
    if (
      m.role !== "用户" ||
      answered.has(m.id) ||
      !(m.status === "发送中" || m.status === "已取消" || (m.status === "失败" && partial))
    )
      return [m];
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
const Card = memo(ReplyCard);
function ReplyText({ text, formatted, className = "", resources = [], onOpen }: {
  text: string;
  formatted?: boolean;
  className?: string;
  resources?: ResourceReference[];
  onOpen: OpenResource;
}) {
  return (
    <div className={`body ${formatted ? "markdown" : ""} ${className}`.trim()}>
      {formatted ? (
        <Suspense fallback={text}>
          <Markdown skipHtml urlTransform={allowUrl} components={{
            a: ({ node: _node, href, children, ...link }) => {
              const resource = findResource(resources, href ?? "");
              if (resource) return resource.kind === "image"
                ? <ResourceImage resource={resource} alt={resource.name} onOpen={onOpen} />
                : <ResourceChip resource={resource} onOpen={onOpen} />;
              if (href?.startsWith("resource:")) {
                // 引用尚未就绪或已被核心降级时不把它当成外部网页打开。
                return <span className="resource-missing">{children}</span>;
              }
              return (
                <a
                  {...link}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => {
                    if (!href) return;
                    event.preventDefault();
                    void openExternal(href);
                  }}
                >{children}</a>
              );
            },
            img: ({ node: _node, src, alt }) => {
              const resource = findResource(resources, src ?? "");
              if (!resource) return <span className="resource-missing">{alt || "外部图片不可显示"}</span>;
              if (resource.kind === "video") return <InlineVideo resource={resource} onOpen={onOpen} />;
              if (resource.kind === "image") return <ResourceImage resource={resource} alt={alt || resource.name} onOpen={onOpen} />;
              return <ResourceChip resource={resource} onOpen={onOpen} />;
            },
          }}>{text}</Markdown>
        </Suspense>
      ) : text}
    </div>
  );
}

function Content({ body, parts, formatted, messageId, resources = [], onOpen, assistant, pending }: {
  body: string;
  parts: ReplyComponent[];
  formatted?: boolean;
  assistant: boolean;
  pending: boolean;
  messageId?: number;
  resources?: ResourceReference[];
  onOpen: OpenResource;
}) {
  const visual = resources.find(({ kind, inline_visual }) => kind === "web" && inline_visual);
  const content = !assistant ? body : formatted
    ? uniqueResourceLinks(body, visual)
    : hideAttachedResourceLinks(body, resources);
  const others = assistant && (
    <MessageResources resources={resources} body={formatted ? content : ""} onOpen={onOpen} featured={visual} assistant />
  );
  if (visual && assistant) {
    const href = `resource:${visual.id}/${visual.version}`;
    const notes = content.trim();
    return (
      <>
        <VisualReply key={href} resource={visual} onOpen={onOpen} />
        {(notes || parts.length > 0) && (
          <details className="visual-notes">
            <summary>查看说明</summary>
            {notes && <ReplyText text={notes} formatted={formatted} resources={resources} onOpen={onOpen} />}
            {parts.map((part, i) => <Card key={i + "/" + part.type} part={part} messageId={messageId} streaming={pending} />)}
          </details>
        )}
        {others}
      </>
    );
  }
  // 只有带主图的回答采用约定的出处标题。其他回答保留原有排版。
  const hasChart = parts.some(({ type }) => type === "curve" || type === "bar");
  const afterChart = hasChart ? content.search(/^#{2,4} 统计口径与来源[ \t]*$/m) : -1;
  return (
    <>
      <ReplyText
        text={afterChart > 0 ? content.slice(0, afterChart).trimEnd() : content}
        formatted={formatted}
        resources={resources}
        onOpen={onOpen}
      />
      {parts.map((part, i) => (
        <Card
          key={i + "/" + part.type + "/" + part.title}
          part={part}
          messageId={messageId}
          streaming={pending}
        />
      ))}
      {afterChart > 0 && (
        <ReplyText text={content.slice(afterChart)} formatted={formatted} className="reply-notes" resources={resources} onOpen={onOpen} />
      )}
      {others}
    </>
  );
}

type Props = {
  message: ChatMessage;
  stream: ReplyStream;
  onGrow: () => void;
  visible: boolean;
  resources?: ResourceReference[];
  onOpen: OpenResource;
  onStop?: (run: number) => Promise<void>;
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
}: Props) {
  const pending = message.status === "生成中";
  const question = message.reply_to;
  const snapshot = useSyncExternalStore(
    pending ? stream.subscribe : noSubscription,
    useCallback(
      () => (pending && question != null ? stream.read(question) : null),
      [pending, question, stream],
    ),
  );
  const body = snapshot?.body ?? message.body;
  const parts = snapshot?.components ?? message.detail.components ??
    (message.detail.component ? [message.detail.component] : emptyParts);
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
        formatted={assistant && !pending}
        pending={pending}
        messageId={message.id > 0 ? message.id : undefined}
        resources={shownResources}
        onOpen={onOpen}
      />
      {pending && (
        <ReplyProgress
          snapshot={snapshot}
          hasContent={Boolean(body.trim() || parts.length || shownResources?.length)}
          onStop={onStop}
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

function ReplyProgress({ snapshot, hasContent, onStop }: {
  snapshot: ReplySnapshot | null;
  hasContent: boolean;
  onStop: Props["onStop"];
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
  if (elapsed < 700) return null;
  const silence = now - lastUpdate.current;
  const stalled = silence >= 15_000;
  const stage = snapshot?.stage ?? "waiting_model";
  const showLabel = stalled || !hasContent || stage === "generating_web" || stage === "thinking";
  const run = snapshot?.run;
  if (!showLabel && run == null) return null;
  async function stop(run: number) {
    setStopping(true);
    try {
      await onStop?.(run);
    } finally {
      setStopping(false);
    }
  }
  return (
    <div className="reply-progress">
      {showLabel && (
        <span className="reply-progress-label" role="status">
          {!stalled && <span className="reply-progress-dot" aria-hidden="true" />}
          {stalled ? "暂未收到新内容" : progressLabel[stage]}
        </span>
      )}
      {stalled && <span>· 已等待 {Math.floor(silence / 1_000)} 秒</span>}
      {run != null && onStop && (
        <button className="quiet" type="button" disabled={stopping} onClick={() => void stop(run)}>
          {stopping ? "正在停止" : "停止回答"}
        </button>
      )}
    </div>
  );
}
