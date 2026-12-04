import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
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
import { InlineVideo, ResourceImage, ResourceChip, VisualReply } from "./Resources";
import { openExternal } from "./client";

// 流事件只唤醒正在回答的消息，历史页可以包含很长的实验原文。
export class ReplyStream {
  private listeners = new Set<() => void>();
  private latest: ReplySnapshot | null = null;
  private recent: number | null = null;
  private settled = new Map<number, string>();
  private viewing = true;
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
  justReceived(question: number) {
    return this.recent === question;
  }
  setViewing(viewing: boolean) {
    this.viewing = viewing;
    if (!viewing) this.recent = null;
  }
  consume(question: number) {
    if (this.recent === question) this.recent = null;
    if (this.latest?.question === question) {
      this.latest = null;
      this.changed();
    }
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
    if (this.viewing) this.recent = snapshot.question;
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
        if (this.viewing) this.recent = data.streaming.question;
        this.changed();
      } else {
        this.receive(data.streaming);
      }
    } else if (this.latest && this.seq <= seqAtRequest) {
      if (
        this.viewing &&
        data.messages.some((m) => m.reply_to === this.latest?.question)
      )
        return;
      // 时间线查询之前的预览已经结束。保留本次消息标识到首次呈现，处理快速完成的请求。
      this.latest = null;
      this.changed();
    }
  }
  reset() {
    this.latest = null;
    this.recent = null;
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
      !(m.status === "发送中" || (m.status === "失败" && partial))
    )
      return [m];
    const reply: ChatMessage = {
      id: -m.id,
      reply_to: m.id,
      role: "云仪",
      created: m.created,
      item: m.item,
      status: m.status === "发送中" ? "生成中" : "回答中断",
      body: partial?.body ?? "",
      detail: { components: partial?.components },
    };
    return [m, reply];
  });
}

const emptyParts: ReplyComponent[] = [];
const Card = memo(ReplyCard);
function contentSize(part: ReplyComponent) {
  if (part.type === "panel") return 1;
  if (part.type === "steps") return part.items.length;
  if (part.type === "curve") return part.points.length;
  if (part.type === "bar") return part.categories.length;
  return part.rows.length;
}
function revealParts(parts: ReplyComponent[], budget: number) {
  const visible: ReplyComponent[] = [];
  for (const part of parts) {
    const minimum =
      part.type === "comparison" || part.type === "curve" || part.type === "bar"
        ? 2
        : 1;
    if (budget < minimum) break;
    const size = contentSize(part);
    if (budget >= size) visible.push(part);
    else if (part.type === "steps")
      visible.push({ ...part, items: part.items.slice(0, budget) });
    else if (part.type === "comparison")
      visible.push({ ...part, rows: part.rows.slice(0, budget) });
    else if (part.type === "curve")
      visible.push({ ...part, points: part.points.slice(0, budget) });
    // 面板、柱状图与实验是原子组件：预算不足时整体等待，不越过它显示后面的卡片。
    else break;
    budget -= size;
  }
  return visible;
}

function ReplyText({ text, formatted, className = "", resources = [], onOpen }: {
  text: string;
  formatted?: boolean;
  className?: string;
  resources?: ResourceReference[];
  onOpen: (resource: ResourceReference) => void;
}) {
  return (
    <div className={`body ${formatted ? "markdown" : ""} ${className}`.trim()}>
      {formatted ? (
        <Suspense fallback={text}>
          <Markdown skipHtml urlTransform={allowUrl} components={{
            a: ({ node: _node, href, children, ...link }) => {
              const resource = findResource(resources, href ?? "");
              if (resource) return <ResourceChip resource={resource} onOpen={onOpen} />;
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
              return resource.kind === "video"
                ? <InlineVideo resource={resource} onOpen={onOpen} />
                : <ResourceImage resource={resource} alt={alt || resource.name} onOpen={onOpen} />;
            },
          }}>{text}</Markdown>
        </Suspense>
      ) : text}
    </div>
  );
}

function Content({ body, parts, formatted, messageId, resources = [], onOpen }: {
  body: string;
  parts: ReplyComponent[];
  formatted?: boolean;
  messageId?: number;
  resources?: ResourceReference[];
  onOpen: (resource: ResourceReference) => void;
}) {
  const visual = resources.find(({ kind, inline_visual }) => kind === "web" && inline_visual);
  if (visual && formatted) {
    const href = `resource:${visual.id}/${visual.version}`;
    const notes = body.replace(/!?\[[^\]\n]*\]\((resource:[^)\s]+)\)/g, (link, target) =>
      target === href ? "" : link
    ).trim();
    return (
      <>
        <VisualReply key={href} resource={visual} onOpen={onOpen} />
        {(notes || parts.length > 0) && (
          <details className="visual-notes">
            <summary>查看说明</summary>
            {notes && <ReplyText text={notes} formatted resources={resources} onOpen={onOpen} />}
            {parts.map((part, i) => <Card key={i + "/" + part.type} part={part} messageId={messageId} />)}
          </details>
        )}
      </>
    );
  }
  // 只有带主图的回答采用约定的出处标题。其他回答保留原有排版。
  const hasChart = parts.some(({ type }) => type === "curve" || type === "bar");
  const afterChart = hasChart ? body.search(/^#{2,4} 统计口径与来源[ \t]*$/m) : -1;
  return (
    <>
      <ReplyText
        text={afterChart > 0 ? body.slice(0, afterChart).trimEnd() : body}
        formatted={formatted}
        resources={resources}
        onOpen={onOpen}
      />
      {parts.map((part, i) => (
        <Card
          key={i + "/" + part.type + "/" + part.title}
          part={part}
          messageId={messageId}
        />
      ))}
      {afterChart > 0 && (
        <ReplyText text={body.slice(afterChart)} formatted={formatted} className="reply-notes" resources={resources} onOpen={onOpen} />
      )}
    </>
  );
}

type Props = {
  message: ChatMessage;
  stream: ReplyStream;
  onGrow: () => void;
  visible: boolean;
  resources?: ResourceReference[];
  onOpen: (resource: ResourceReference) => void;
};
export const MessageContent = memo(function MessageContent({
  message,
  stream,
  onGrow,
  visible,
  resources,
  onOpen,
}: Props) {
  const pending = message.status === "生成中";
  const question = message.reply_to;
  const [live, setLive] = useState(
    () => pending || (question != null && stream.justReceived(question)),
  );
  useEffect(() => {
    if (pending) setLive(true);
    else if (question != null) stream.consume(question);
  }, [pending, question, stream]);
  const parts =
    message.detail.components ??
    (message.detail.component ? [message.detail.component] : emptyParts);
  return live || pending ? (
    <LiveContent
      message={message}
      parts={parts}
      stream={stream}
      onGrow={onGrow}
      visible={visible}
      resources={resources}
      onOpen={onOpen}
    />
  ) : (
    <Content
      body={message.body}
      parts={parts}
      formatted={message.role === "云仪"}
      messageId={message.id > 0 ? message.id : undefined}
      resources={resources}
      onOpen={onOpen}
    />
  );
});

const noSubscription = () => () => {};
function LiveContent({
  message,
  parts,
  stream,
  onGrow,
  visible: isVisible,
  resources,
  onOpen,
}: Props & { parts: ReplyComponent[] }) {
  const pending = message.status === "生成中";
  const question = message.reply_to!;
  const snapshot = useSyncExternalStore(
    pending ? stream.subscribe : noSubscription,
    useCallback(
      () => (pending ? stream.read(question) : null),
      [pending, question, stream],
    ),
  );
  const body = snapshot?.body ?? message.body;
  const cards = snapshot?.components ?? parts;
  const shownResources = snapshot?.resources ?? resources;
  const rows = cards.reduce((sum, card) => sum + contentSize(card), 0);
  const target = useRef({ body, rows });
  const [cursor, setCursor] = useState({ text: 0, rows: 0 });
  const immediate =
    !isVisible ||
    message.status === "回答中断" ||
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const behind =
    !immediate && (cursor.text < body.length || cursor.rows < rows);
  // 固定节拍不随每次网络分片重置。大段积压按比例追上，常规短块逐字揭示。
  useLayoutEffect(() => {
    target.current = { body, rows };
    if (immediate && (cursor.text !== body.length || cursor.rows !== rows))
      setCursor({ text: body.length, rows });
    else if (cursor.text > body.length || cursor.rows > rows)
      setCursor({
        text: Math.min(cursor.text, body.length),
        rows: Math.min(cursor.rows, rows),
      });
  }, [body, rows, cursor, immediate]);
  useEffect(() => {
    if (!behind) return;
    const timer = window.setInterval(() => {
      const next = target.current;
      setCursor((old) => {
        let text = Math.min(
          next.body.length,
          old.text +
            Math.max(1, Math.floor((next.body.length - old.text) / 36)),
        );
        // 不把 UTF-16 代理对拆成可见的替代字符。
        if (text < next.body.length && /[\uDC00-\uDFFF]/.test(next.body[text]))
          text++;
        return {
          text,
          rows: Math.min(
            next.rows,
            old.rows + Math.max(1, Math.floor((next.rows - old.rows) / 18)),
          ),
        };
      });
    }, 18);
    return () => window.clearInterval(timer);
  }, [behind]);
  const budget = immediate ? rows : cursor.rows;
  const visible = useMemo(
    () => (budget >= rows ? cards : revealParts(cards, budget)),
    [cards, rows, budget],
  );
  useLayoutEffect(() => {
    onGrow();
  }, [cursor, snapshot, onGrow]);
  return (
    <Content
      body={immediate ? body : body.slice(0, cursor.text)}
      parts={visible}
      formatted={!pending && !behind && message.status === "完成"}
      messageId={message.id > 0 ? message.id : undefined}
      resources={shownResources}
      onOpen={onOpen}
    />
  );
}
