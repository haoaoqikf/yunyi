import { useEffect, useId, useRef, useState } from "react";
import { ArrowDownLeft, ChevronDown, Compass } from "lucide-react";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { call, type DiscoveryItem, type DiscoverySnapshot } from "./client";

const groups = [
  { kind: "change", label: "有新变化" },
  { kind: "capability", label: "可以试试" },
] as const;

const sourceDate = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" });

function dateLabel(value?: string) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? sourceDate.format(date) : null;
}

function DiscoveryRow({ item, draftBlocked, busy, onChoose, onSkip }: {
  item: DiscoveryItem;
  draftBlocked: boolean;
  busy: boolean;
  onChoose: (draft: string) => void;
  onSkip: () => void;
}) {
  const id = useId();
  const date = dateLabel(item.source?.time);
  return (
    <li className="discovery-row">
      <Button
        variant="quiet"
        className="discovery-choice"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-reason`}
        title="填入对话草稿"
        disabled={draftBlocked || busy}
        onClick={() => onChoose(item.draft)}
      >
        <span className="discovery-copy">
          <strong id={`${id}-title`}>{item.title}</strong>
          <span id={`${id}-reason`}>{item.reason}</span>
          {item.source && <small>{item.source.label}{date && <> · <time dateTime={item.source.time}>{date}</time></>}</small>}
        </span>
        <ArrowDownLeft size={16} strokeWidth={1.5} aria-hidden="true" />
      </Button>
      <Button
        variant="quiet"
        className="discovery-skip"
        aria-label={`略过：${item.title}`}
        disabled={busy}
        onClick={onSkip}
      >略过</Button>
    </li>
  );
}

export function Discovery({ data, ambient, draftBlocked, busy, blockedBySurface, onChoose, run }: {
  data?: DiscoverySnapshot;
  ambient: boolean;
  draftBlocked: boolean;
  busy: boolean;
  blockedBySurface: boolean;
  onChoose: (text: string) => void;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const panelId = useId();
  const items = (data?.items ?? []).slice(0, 3);
  const hasChanges = items.some(({ kind }) => kind === "change");

  function close(refocus = true) {
    setOpen(false);
    if (refocus) button.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!region.current?.contains(event.target as Node)) close(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && region.current?.contains(document.activeElement)) {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  useEffect(() => {
    if (blockedBySurface) setOpen(false);
  }, [blockedBySurface]);

  return (
    <div className="discovery-shell" ref={region} onBlur={event => {
      if (event.relatedTarget && !region.current?.contains(event.relatedTarget as Node)) close(false);
    }}>
      <Button variant="quiet" className="discovery-toggle" ref={button} type="button" aria-expanded={open}
        aria-controls={open ? panelId : undefined} disabled={blockedBySurface}
        aria-description={ambient && hasChanges ? "有新变化" : undefined}
        onClick={() => { if (open) close(); else setOpen(true); }}>
        <Compass size={16} strokeWidth={1.5} aria-hidden="true" />
        值得看看
        {ambient && hasChanges && <span className="discovery-dot" aria-hidden="true" />}
        <ChevronDown size={12} strokeWidth={1.5} aria-hidden="true" />
      </Button>
      {open && (
        <section className="discovery-popover" id={panelId} aria-labelledby={`${panelId}-heading`} tabIndex={-1} ref={panel}>
          <header className="discovery-header">
            <h2 id={`${panelId}-heading`}>值得看看</h2>
            <Button variant="quiet" className="discovery-close" onClick={() => close()} aria-label="关闭值得看看">
              <Icon name="close" size="small" />
            </Button>
          </header>
          {items.length ? <>
            <p className="discovery-hint">{draftBlocked ? "已有草稿，清空后可填入建议。" : "点一条填入对话，编辑后再发送。"}</p>
            {groups.map(({ kind, label }) => {
              const matches = items.filter(item => item.kind === kind);
              if (!matches.length) return null;
              return <div className="discovery-group" key={kind}>
                <h3>{label}</h3>
                <ul>{matches.map(item => <DiscoveryRow
                  key={item.id}
                  item={item}
                  draftBlocked={draftBlocked}
                  busy={busy}
                  onChoose={draft => { close(false); onChoose(draft); }}
                  onSkip={() => {
                    // Keep keyboard focus in the region when this row is removed.
                    panel.current?.focus({ preventScroll: true });
                    void run(() => call("discovery.dismiss", { id: item.id }));
                  }}
                />)}</ul>
              </div>;
            })}
          </> : <p className="discovery-hint">暂时没有值得推荐的内容。</p>}
        </section>
      )}
    </div>
  );
}
