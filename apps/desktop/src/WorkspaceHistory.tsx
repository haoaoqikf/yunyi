import type { ResourceReference } from "./contracts/resource";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { call, errorText } from "./client";
import { hasAdditionalWork } from "./contentNavigation";
import { figureAnchors } from "./openui/figureAnchors";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { Input } from "./design-system/components/Input";
import "./workspace-history.css";
import { QuestionPreview, useHistoryQuestionBodies } from "./historyQuestionBodies";

type Entry = { kind: "analysis" | "structured" | "turn"; id: number; title: string; updated: string; turns: number;
  match: "question" | "answer" | "file"; excerpt: string; filename: string | null; reply: number | null };
type Turn = { id: number; question: string; question_preview?: true; answer: string; answer_preview?: number; created: string; resources: ResourceReference[] };
function HistoryAnswer({ item, bodies }: { item: Turn; bodies: ReturnType<typeof useHistoryQuestionBodies> }) {
  const reply = item.answer_preview;
  const state = reply === undefined ? undefined : bodies.bodies.get(reply);
  const clipped = reply !== undefined && state?.body === undefined;
  const paragraph = useRef<HTMLParagraphElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!clipped && restoreFocus.current) {
      restoreFocus.current = false;
      if (document.activeElement === document.body) paragraph.current?.focus({preventScroll:true});
    }
  }, [clipped]);
  return <>
    <p ref={paragraph} tabIndex={-1} className="history-answer">{historyAnswerText(state?.body ?? item.answer)}{clipped && "…"}</p>
    {clipped && <Button variant="quiet" type="button" aria-disabled={state?.pending}
      onClick={event => {
        if (state?.pending) return;
        restoreFocus.current = event.detail === 0;
        void bodies.load(reply);
      }}>{state?.pending ? "正在读取原文…" : "查看完整回答"}</Button>}
    {state?.failed && <p role="status">暂时无法读取完整回答，请重试。</p>}
  </>;
}
type Page<T> = { items: T[]; before: number | null };
const empty = { items: [], before: null };
const entryKey = ({kind, id}: Entry) => `${kind}:${id}`;

export function historicalIntent(text: string): { query: string; direct: boolean; presentation?: HistoryPresentation } | undefined {
  const words = text.trim().replace(/[。！!]+$/, "");
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:打开|显示|查看|看一下|看看)\s*(?:(?:我的|任务|对话)\s*)?历史(?:记录)?$/.test(words)) return { query: "", direct: false };
  if (/[?？]/.test(words) || hasAdditionalWork(words)) return undefined;
  // An explicitly named topic and request for the original wording is a read,
  // not a new model job. More open-ended requests still reach the agent.
  const original = /^(?:请(?:帮我)?|帮我)?\s*(?:把|将)(?:上次|之前|以前|刚才)(?:聊过|说过)?关于[「“]?([^「」“”，,。；;\n]{1,100}?)[」”]?(?:的)?(?:原话|原回答|原问题)(?:找|翻|调)出来(?:看(?:看|一下)?)?$/.exec(words);
  if (original) return {query: original[1].trim(), direct:false, presentation:"inspect"};
  const direct = /^(?:请|帮我)?\s*(?:回到|回看|接着看)\s*(?:上次|之前|刚才)(?:聊的|说的|的)?(?:那条)?\s*(.{1,100}?)\s*(?:的记录|的回答|原回答)?$/.exec(words);
  if (direct) return { query: direct[1].trim(), direct: true };
  // Only explicit history scopes take the local shortcut; a bare search may
  // be asking about a public source rather than an earlier conversation.
  const find = /^(?:请(?:帮我)?|帮我)?\s*(?:找(?:一下|一找|找)?|搜索|查找)\s*(?:我)?\s*(?:历史(?:记录)?[里中]|上次(?:的|做的|聊的|聊)?|以前(?:的|做的|聊的|聊)?|之前(?:的|做的|聊的|聊)?)\s*[：:]?\s*(.{1,120}?)\s*(?:的记录)?$/.exec(words);
  return find?.[1]?.trim() ? { query: find[1].trim(), direct: false } : undefined;
}

// History is a text summary, not a second dynamic renderer. Follow the
// regular answer parser so code sample markers remain genuine prose.
function historyAnswerText(answer: string) {
  const body = answer.replace(/^<!-- yunyi-report -->[ \t]*(?:\r?\n|$)/, "");
  const anchors = figureAnchors(body);
  let start = 0;
  let clean = "";
  for (const anchor of anchors) {
    clean += body.slice(start, anchor.start);
    clean += [anchor.narration?.takeaway, anchor.narration?.note].filter(Boolean).join("\n");
    start = anchor.end;
  }
  return clean + body.slice(start);
}

export type HistoryPresentation = "inspect" | "resume";

export function WorkspaceHistory({ initial, direct, presentation, onJump, onResume, onResource, onTranscript }: {
  initial: string;
  direct: boolean;
  onJump: (id: number) => void;
  presentation?: HistoryPresentation;
  onResume: (id: number, kind: Entry["kind"]) => void;
  onResource: (ref: ResourceReference) => void;
  onTranscript: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const autoOpen = useRef(direct || Boolean(initial && presentation));
  const callbacks = useRef({onJump, onResume});
  useLayoutEffect(() => { callbacks.current = {onJump, onResume}; });
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const lastEntry = useRef<string | null>(null);
  const request = useRef(0);
  const listQuery = useRef<string | null>(null);
  const [query, setQuery] = useState(initial);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [results, setResults] = useState<Page<Entry>>(empty);
  const [detail, setDetail] = useState<Page<Turn>>(empty);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ text: string; before: number | null } | null>(null);
  const historicalQuestions = useHistoryQuestionBodies();
  const historicalAnswers = useHistoryQuestionBodies("answer");
  const focusBack = useRef(false);
  const loadEarlier = useRef<HTMLButtonElement>(null);
  const retryPage = useRef<HTMLButtonElement>(null);
  const pageFocus = useRef<{ticket: number; count: number; detail: boolean} | null>(null);
  useLayoutEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    if (selected) back.current?.focus();
    else if (focusBack.current) {
      focusBack.current = false;
      // Returning remounts the list. The previous button node is detached,
      // so resolve its stable result identity against the restored results.
      const trigger = lastEntry.current && list.current?.querySelector<HTMLButtonElement>(
        `button[data-history-entry="${lastEntry.current}"]`);
      (trigger || search.current)?.focus();
    }
  }, [selected]);

  useLayoutEffect(() => {
    if (loading || !pageFocus.current) return;
    const pending = pageFocus.current;
    pageFocus.current = null;
    if (pending.ticket !== request.current || pending.detail !== Boolean(selected)) return;
    const active = document.activeElement;
    // Leave the user's later focus changes alone. A removed load button
    // (last page or error) returns the active element to the document body.
    if (active !== loadEarlier.current && active !== document.body) return;
    const selector = pending.detail ? "li[data-history-turn]" : "button[data-history-entry]";
    const nextEntry = list.current?.querySelectorAll<HTMLElement>(selector)[pending.count];
    (notice ? retryPage.current : nextEntry ?? loadEarlier.current)?.focus();
  }, [loading, notice, results, detail, selected]);

  async function load(before: number | null, ticket: number) {
    setNotice(null); setLoading(true);
    if (before === null) {
      if (selected) setDetail(empty);
      else setResults(empty);
    }
    try {
      if (selected) {
        const { historyDetail } = await call<{ historyDetail: Page<Turn> }>("history.inspect", {
          kind: selected.kind, id: selected.id, ...(before !== null ? { before } : {}),
        });
        if (request.current === ticket) setDetail(current => ({
          items: before === null ? historyDetail.items : [...current.items, ...historyDetail.items],
          before: historyDetail.before,
        }));
      } else {
        const { history } = await call<{ history: Page<Entry> }>("history.search", {
          query: query.trim(), ...(before !== null ? { before } : {}),
        });
        if (request.current === ticket) {
          const followMatch = autoOpen.current && before === null;
          autoOpen.current = false;
          if (followMatch && history.before === null && history.items.length === 1) {
            const [match] = history.items;
            if (presentation === "resume") {
              callbacks.current.onResume(match.id, match.kind);
              return;
            }
            if (presentation === "inspect") {
              lastEntry.current = entryKey(match);
              setSelected(match);
            }
            else if (match.reply && match.match !== "file") {
              callbacks.current.onJump(match.reply);
              return;
            }
          }
          listQuery.current = query;
          setResults(current => ({
            items: before === null ? history.items : [...current.items, ...history.items],
            before: history.before,
          }));
        }
      }
    } catch (error) {
      if (request.current === ticket) setNotice({ text: errorText(error), before });
    } finally {
      if (request.current === ticket) setLoading(false);
    }
  }

  useEffect(() => {
    const ticket = ++request.current;
    if (!selected && listQuery.current === query) { setNotice(null); setLoading(false); return; }
    const timer = window.setTimeout(() => void load(null, ticket), selected ? 0 : 180);
    return () => { window.clearTimeout(timer); request.current++; };
  }, [query, selected]);

  const before = selected ? detail.before : results.before;
  const [best, ...others] = results.items;
  const featured = query.trim() && best;
  function choose(row: Entry) {
    request.current++; lastEntry.current = entryKey(row); setDetail(empty); setNotice(null); setLoading(true); setSelected(row);
  }
  function rows(items: Entry[]) {
    return <ul className="history-items">{items.map(row => <li key={entryKey(row)}>
      <Button variant="bare" type="button" className="history-row" data-history-entry={entryKey(row)} onClick={() => choose(row)}>
        <Icon name={row.filename ? "file" : "history"} size="toolbar" />
        <span><strong>{row.filename || row.title}</strong>
          <small>{timeLabel(row.updated)}{row.filename ? " · 文件名匹配" : row.kind === "turn" ? " · 对话" : ` · 数据分析 ${row.turns} 轮`}</small>
          {query.trim() && row.excerpt && row.excerpt !== row.title && !row.filename && <small className="history-excerpt">{row.excerpt}</small>}
        </span><span aria-hidden="true">›</span>
      </Button>
    </li>)}</ul>;
  }
  return <section className="workspace-utility workspace-history" aria-label="历史记录">
    <div className="utility-reading">
      <h2 ref={title} tabIndex={-1} className="history-title">历史记录</h2>
      {selected ? <header className="history-selection">
        <Button variant="quiet" ref={back} onClick={() => {
          request.current++; focusBack.current = true; setNotice(null); setSelected(null);
        }}>返回列表</Button>
        <h3>{selected.filename || selected.title}</h3>
        <div className="utility-actions">
          {selected.reply && <Button variant="quiet" onClick={() => onJump(selected.reply!)}>回到原回答</Button>}
          <Button variant="quiet" onClick={() => onResume(selected.id, selected.kind)}>继续这一项</Button>
        </div>
      </header> : <div className="history-search">
        <Input ref={search} type="search" aria-label="搜索历史" placeholder="搜索问题、回答或文件名"
          maxLength={120} value={query} onChange={event => {
            autoOpen.current = false;
            request.current++; listQuery.current = null; setResults(empty); setNotice(null); setLoading(true); setQuery(event.target.value);
          }} />
        <Button variant="quiet" onClick={() => onTranscript()}>查看连续对话</Button>
      </div>}
      <div ref={list} className="history-content" aria-busy={loading}>
        {selected ? <ol className="history-turns">{detail.items.map(item => <li key={item.id} data-history-turn tabIndex={-1}>
          <time>{timeLabel(item.created)}</time>
          {item.question_preview
            ? <QuestionPreview text={item.question} id={item.id}
              state={historicalQuestions.bodies.get(item.id)} load={historicalQuestions.load} />
            : <p className="history-question">{historicalQuestions.bodies.get(item.id)?.body ?? item.question}</p>}
          {item.answer && <HistoryAnswer item={item} bodies={historicalAnswers} />}
          {item.resources.length > 0 && <ul aria-label="本轮关联文件">{item.resources.map(ref => (
            <li key={ref.id + "/" + ref.version}>
              <Button variant="quiet" onClick={() => onResource(ref)}>{ref.name}</Button>
            </li>
          ))}</ul>}
        </li>)}</ol> : featured ? <>
          <p className="history-result-count">{results.items.length}{results.before !== null && "+"} 条相关记录</p>
          <section className="history-best" aria-label={results.items.length === 1 ? "匹配结果" : "最相关结果"}>
            <p className="utility-kicker">{results.items.length === 1 ? "匹配结果" : "最相关"} · {timeLabel(best.updated)}</p>
            <h3>{best.filename || best.title}</h3>
            {best.excerpt && best.excerpt !== best.title && !best.filename && <p className="history-excerpt">{best.excerpt}</p>}
            <div className="utility-actions">
              {best.reply && <Button variant="quiet" className="utility-link" onClick={() => onJump(best.reply!)}>回到原回答</Button>}
              <Button variant="quiet" aria-label={`查看详情：${best.filename || best.title}`}
                data-history-entry={entryKey(best)} onClick={() => choose(best)}>{best.filename ? "查看关联文件" : "查看详情"}</Button>
            </div>
          </section>
          {others.length > 0 && <section className="history-other" aria-label="其他结果">
            <h3>其他结果</h3>{rows(others)}
          </section>}
        </> : rows(results.items)}
        {loading && <p role="status">正在读取本地历史…</p>}
        {notice && <p role="alert">{notice.text} <Button variant="quiet" ref={retryPage}
          onClick={() => void load(notice.before, ++request.current)}>重试</Button></p>}
        {!loading && !notice && !(selected ? detail.items : results.items).length && <p>没有找到历史记录。</p>}
        {before !== null && !notice && (!loading || !selected) &&
          <Button variant="quiet" ref={loadEarlier} aria-disabled={loading} onClick={event => {
            if (loading) return;
            const ticket = ++request.current;
            pageFocus.current = event.detail === 0 ? {ticket, count: selected ? detail.items.length : results.items.length, detail: Boolean(selected)} : null;
            void load(before, ticket);
          }}>加载更早的记录</Button>}
      </div>
    </div>
  </section>;
}

function timeLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString("zh-CN", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}
