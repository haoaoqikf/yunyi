import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { call, errorText, type ResourceReference } from "./client";
import { Button } from "./design-system/components/Button";
import { IconButton } from "./design-system/components/IconButton";
import { Input } from "./design-system/components/Input";
import { useNativeDialog } from "./design-system/components/useNativeDialog";
import "./workspace-history.css";

type Entry = { kind: "analysis" | "structured" | "turn"; id: number; title: string; updated: string; turns: number };
type Turn = { id: number; question: string; answer: string; created: string; resources: ResourceReference[] };
type Page<T> = { items: T[]; before: number | null };
const empty = { items: [], before: null };

export function historicalIntent(text: string): string | undefined {
  const words = text.trim().replace(/[。！!]+$/, "");
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:打开|显示|查看|看一下|看看)\s*(?:(?:我的|任务|对话)\s*)?历史(?:记录)?$/.test(words)) return "";
  const authoring = /^(?:请(?:帮我)?|帮我)?\s*(?:找(?:一下|一找)?|搜索|查找)\s*(?:我)?\s*(?:(?:历史(?:记录)?[里中]|上次(?:的|做的)?|以前(?:的|做的)?|之前(?:的|做的)?)\s*)[：:]?\s*(.{1,120})$/;
  if (/[?？]/.test(words)) return undefined;
  return authoring.exec(words)?.[1]?.trim();
}

export function WorkspaceHistory({ initial, onClose, onResume, onResource }: {
  initial: string;
  onClose: () => void;
  onResume: (id: number, kind: Entry["kind"]) => void;
  onResource: (ref: ResourceReference) => void;
}) {
  const dialog = useNativeDialog();
  const search = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const lastEntry = useRef<HTMLButtonElement | null>(null);
  const request = useRef(0);
  const listQuery = useRef<string | null>(null);
  const [query, setQuery] = useState(initial);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [results, setResults] = useState<Page<Entry>>(empty);
  const [detail, setDetail] = useState<Page<Turn>>(empty);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const focusBack = useRef(false);
  useLayoutEffect(() => { search.current?.focus(); }, []);
  useLayoutEffect(() => {
    if (selected) back.current?.focus();
    else if (focusBack.current) {
      focusBack.current = false;
      (lastEntry.current?.isConnected ? lastEntry.current : search.current)?.focus();
    }
  }, [selected]);

  async function load(before: number | null, ticket: number) {
    setNotice(""); setLoading(true);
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
          listQuery.current = query;
          setResults(current => ({
            items: before === null ? history.items : [...current.items, ...history.items],
            before: history.before,
          }));
        }
      }
    } catch (error) {
      if (request.current === ticket) setNotice(errorText(error));
    } finally {
      if (request.current === ticket) setLoading(false);
    }
  }

  useEffect(() => {
    const ticket = ++request.current;
    if (!selected && listQuery.current === query) { setNotice(""); setLoading(false); return; }
    const timer = window.setTimeout(() => void load(null, ticket), selected ? 0 : 180);
    return () => { window.clearTimeout(timer); request.current++; };
  }, [query, selected]);

  const before = selected ? detail.before : results.before;
  return <dialog ref={dialog} className="workspace-history" aria-labelledby="workspace-history-title" onCancel={event => {
    event.preventDefault(); onClose();
  }}>
    <header>
      {selected && <Button variant="quiet" ref={back} onClick={() => {
        request.current++; focusBack.current = true; setSelected(null);
      }}>返回列表</Button>}
      <h2 id="workspace-history-title">历史记录</h2>
      <IconButton variant="quiet" label="关闭历史" icon="close" onClick={onClose} />
    </header>
    {selected ? <div className="history-selection">
      <h3>{selected.title}</h3>
      {selected.kind !== "turn" && <Button variant="quiet" onClick={() => onResume(selected.id, selected.kind)}>继续此分析</Button>}
    </div> : <div className="history-search">
      <Input ref={search} type="search" aria-label="搜索历史" placeholder="搜索问题、回答或文件名"
        maxLength={120} value={query} onChange={event => {
          request.current++; listQuery.current = null; setResults(empty); setLoading(true); setQuery(event.target.value);
        }} />
    </div>}
    <div className="history-scroll" aria-busy={loading}>
      {selected ? <ol className="history-turns">{detail.items.map(item => <li key={item.id}>
        <time>{timeLabel(item.created)}</time>
        <p className="history-question">{item.question}</p>
        {item.answer && <p className="history-answer">{item.answer}</p>}
        {item.resources.length > 0 && <ul aria-label="本轮关联文件">{item.resources.map(ref => (
          <li key={ref.id + "/" + ref.version}>
            <Button variant="quiet" onClick={() => onResource(ref)}>{ref.name}</Button>
          </li>
        ))}</ul>}
      </li>)}</ol> : <ul className="history-items">{results.items.map(row => <li key={row.kind + row.id}>
        <button type="button" className="history-row" onClick={event => {
          request.current++; lastEntry.current = event.currentTarget; setDetail(empty); setLoading(true); setSelected(row);
        }}>
          <strong>{row.title}</strong>
          <small>{row.kind !== "turn" ? `数据分析 · ${row.turns} 轮` : "对话"} · {timeLabel(row.updated)}</small>
        </button>
      </li>)}</ul>}
      {loading && <p role="status">正在读取本地历史…</p>}
      {notice && <p role="alert">{notice} <Button variant="quiet" onClick={() => void load(null, ++request.current)}>重试</Button></p>}
      {!loading && !notice && !(selected ? detail.items : results.items).length && <p>没有找到历史记录。</p>}
      {before !== null && !loading && !notice && <Button variant="quiet" onClick={() => void load(before, ++request.current)}>加载更早的记录</Button>}
    </div>
  </dialog>;
}

function timeLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString("zh-CN", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}
