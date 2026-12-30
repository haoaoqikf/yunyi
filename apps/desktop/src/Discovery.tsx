import type { DiscoveryItem } from "./contracts/conversation";
import { m } from "motion/react";
import { EnteringRail, RailGroup, RailItems, railRowMotion, useSurfaceTiming } from "./design-system/SurfaceMotion";
import { useLayoutEffect, useRef } from "react";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { WebLink } from "./webLink";
import "./discovery-empty.css";

const groups = [
  { kind: "change", label: "相关发现" },
  { kind: "capability", label: "可以试试" },
] as const;

const sourceDate = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" });

function dateLabel(value?: string) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? sourceDate.format(date) : null;
}

export function DiscoveryEmpty() {
  return <header className="discovery-empty">
    <h2 data-discovery-heading tabIndex={-1}>发现</h2>
    <p role="status">暂无新发现</p>
  </header>;
}

export function Discovery({ items, draftBlocked, busy, onChoose, onDismiss, onInspect }: {
  items: DiscoveryItem[];
  draftBlocked: boolean;
  busy: boolean;
  onChoose: (item: DiscoveryItem) => void;
  onDismiss: (id?: string) => void;
  onInspect: (id: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { view } = useSurfaceTiming();
  const rowMotion = railRowMotion(view);
  const pendingDismissal = useRef<{ id: string; candidates: string[] } | null>(null);
  const rowActions = useRef(new Map<string, HTMLButtonElement>());
  useLayoutEffect(() => {
    const dismissed = pendingDismissal.current;
    if (!dismissed || items.some(item => item.id === dismissed.id)) return;
    pendingDismissal.current = null;
    if (document.activeElement !== document.body && document.activeElement !== heading.current &&
      !(document.activeElement instanceof HTMLElement && document.activeElement.closest("[data-discovery-item]")?.getAttribute("data-discovery-item") === dismissed.id)) return;
    const next = dismissed.candidates.map(id => rowActions.current.get(id)).find(button => button && !button.disabled);
    (next ?? heading.current)?.focus({ preventScroll: true });
  }, [items, busy]);
  function dismiss(id?: string) {
    if (id !== undefined) {
      const ordered = groups.flatMap(({ kind }) => items.filter(item => item.kind === kind).map(item => item.id));
      const index = ordered.indexOf(id);
      pendingDismissal.current = { id, candidates: [...ordered.slice(index + 1), ...ordered.slice(0, index).reverse()] };
    } else {
      pendingDismissal.current = null;
      heading.current?.focus({ preventScroll: true });
    }
    onDismiss(id);
  }
  return (
    <EnteringRail className="discovery-panel" aria-labelledby="discovery-heading">
      <header className="discovery-header">
        <h2 id="discovery-heading" data-discovery-heading ref={heading} tabIndex={-1}>发现</h2>
        <Button variant="quiet" className="discovery-ignore" disabled={busy} onClick={() => dismiss()}>全部忽略</Button>
      </header>
      {draftBlocked && <p className="discovery-hint">已有草稿，清空后可填入建议。</p>}
      <RailGroup>{groups.map(({ kind, label }) => {
        const group = items.filter(item => item.kind === kind);
        if (!group.length) return null;
        return <m.div key={kind} className="discovery-group" {...rowMotion}>
          <section className="discovery-group-content" aria-label={label}>
          <h3>{label}</h3>
          <RailItems>{group.map(item => {
            const date = dateLabel(item.source?.time);
            const action = kind === "change" ? "深入研究" : "填入问题";
            return <m.li className="discovery-row" data-discovery-item={item.id} key={item.id} {...rowMotion}>
              <div className="discovery-copy">
                <h4>{item.title}</h4>
                <p>{item.reason}</p>
                {item.evidence && <p className="discovery-evidence">依据：{item.evidence}</p>}
                {item.source && <small>{item.finding && <>新发现 · </>}
                  <WebLink href={item.source.url} aria-label={`查看来源：${item.title}`}>{item.source.label}</WebLink>
                  {date && <> · <time dateTime={item.source.time}>{date}</time></>}
                </small>}
              </div>
              <div className="discovery-actions">
                <Button variant="quiet" className="discovery-fill" disabled={draftBlocked || busy}
                  aria-label={`${action}：${item.title}`} onClick={() => onChoose(item)}>
                  {action} <Icon name="forward" size="small" />
                </Button>
                <div className="discovery-secondary">
                  <Button variant="quiet" className="discovery-ignore" aria-label={`查看发现：${item.title}`} data-discovery-inspect={item.id}
                    ref={node => { if (node) rowActions.current.set(item.id, node); else rowActions.current.delete(item.id); }}
                    onClick={() => onInspect(item.id)}>详情</Button>
                  <Button variant="quiet" className="discovery-ignore" disabled={busy}
                    aria-label={`忽略：${item.title}`} onClick={() => dismiss(item.id)}>忽略</Button>
                </div>
              </div>
            </m.li>;
          })}</RailItems>
          </section>
        </m.div>;
      })}</RailGroup>
    </EnteringRail>
  );
}

export function DiscoveryDetail({item, draftBlocked, busy, onChoose, onSource}: {
  item?: DiscoveryItem;
  draftBlocked: boolean;
  busy: boolean;
  onChoose: (item: DiscoveryItem) => void;
  onSource: (url: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const published = dateLabel(item?.source?.time);
  useLayoutEffect(() => { heading.current?.focus({preventScroll:true}); },[item?.id]);
  return <section className="workspace-utility" aria-label="发现详情">
    <div className="utility-reading discovery-detail">
      <p className="utility-kicker">发现</p>
      <h2 className="history-title" ref={heading} tabIndex={-1}>{item?.title ?? "这条发现已不可用"}</h2>
      {item && <>
        <p>{item.reason}</p>
        {item.evidence && <div className="discovery-detail-evidence"><h3>依据</h3><p>{item.evidence}</p></div>}
        {item.source && published && <p className="utility-kicker">来源日期：<time dateTime={item.source.time}>{published}</time></p>}
        {item.source?.url && <Button variant="quiet" type="button" onClick={() => onSource(item.source!.url!)}>
          查看来源 · {item.source.label}
        </Button>}
        <Button variant="quiet" type="button" disabled={draftBlocked || busy} onClick={() => onChoose(item)}>
          {item.kind === "change" ? "深入研究" : "填入问题"}
        </Button>
        {draftBlocked && <p className="utility-kicker">已有草稿，清空后可填入建议。</p>}
      </>}
    </div>
  </section>;
}
