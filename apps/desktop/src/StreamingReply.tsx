import {
  createContext,
  lazy,
  Suspense,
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
import { allowUrl, findResource } from "./resource";
import { InlineVideo, MessageResources, ResourceImage, ResourceChip, VisualReply, uniqueResourceLinks, type OpenResource } from "./Resources";
import { openExternal } from "./client";
import { splitReplyBlocks } from "./openui/splitReplyBlocks";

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
const emptyResources: ResourceReference[] = [];
const Card = memo(ReplyCard);
const OpenUIVisualBlock = lazy(() => import("./openui/ReplyBlocks").then((mod) => ({ default: mod.OpenUIVisualBlock })));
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
    if (resource) return resource.kind === "image"
      ? <ResourceImage resource={resource} alt={resource.name} onOpen={onOpen} />
      : <ResourceChip resource={resource} onOpen={onOpen} />;
    if (!href || href.startsWith("resource:")) {
      // 未登记的资源不会交给系统浏览器。
      return <span className="resource-missing">{children}</span>;
    }
    return (
      <a
        {...link}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => {
          event.preventDefault();
          void openExternal(href);
        }}
      >{children}</a>
    );
  },
  img: function ReplyImage({ node: _node, src, alt }) {
    const { resources, onOpen } = useContext(ReplyMarkdownContext)!;
    const resource = findResource(resources, src ?? "");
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
    <div className={formatted ? "body markdown" : "body"}>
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
      if (block.kind === "openui") {
        return <Suspense key={key} fallback={<p role="status">正在加载图形…</p>}>
          <OpenUIVisualBlock source={block.value}
            streaming={Boolean(isTail && unfinished && block.partial)} messageId={messageId} />
        </Suspense>;
      }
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
      <Card key={`visual-${index}`} part={part} messageId={messageId} block={index} />,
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
          <details className="visual-notes">
            <summary>查看说明</summary>
            {mixed}
          </details>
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
