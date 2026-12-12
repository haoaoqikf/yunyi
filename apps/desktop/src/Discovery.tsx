import { SidebarGroup, SidebarGroupLabel } from "./design-system/components/ui/sidebar";
import { EnteringRail } from "./design-system/SurfaceMotion";
import { useRef } from "react";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { WebLink } from "./webLink";
import type { DiscoveryItem } from "./client";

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

export function Discovery({ items, draftBlocked, busy, onChoose, onDismiss }: {
  items: DiscoveryItem[];
  draftBlocked: boolean;
  busy: boolean;
  onChoose: (text: string) => void;
  onDismiss: (id?: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  function dismiss(id?: string) {
    heading.current?.focus({ preventScroll: true });
    onDismiss(id);
  }
  return (
    <EnteringRail className="discovery-panel" aria-labelledby="discovery-heading">
      <header className="discovery-header">
        <h2 id="discovery-heading" ref={heading} tabIndex={-1}>发现</h2>
        <Button variant="quiet" className="discovery-ignore" disabled={busy} onClick={() => dismiss()}>全部忽略</Button>
      </header>
      {draftBlocked && <p className="discovery-hint">已有草稿，清空后可填入建议。</p>}
      {groups.map(({ kind, label }) => {
        const group = items.filter(item => item.kind === kind);
        if (!group.length) return null;
        return <SidebarGroup className="discovery-group" key={kind} aria-label={label}>
          <SidebarGroupLabel>{label}</SidebarGroupLabel>
          <ul>{group.map(item => {
            const date = dateLabel(item.source?.time);
            const action = kind === "change" ? "深入研究" : "填入问题";
            return <li className="discovery-row" key={item.id}>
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
                  aria-label={`${action}：${item.title}`} onClick={() => onChoose(item.draft)}>
                  {action} <Icon name="forward" size="small" />
                </Button>
                <Button variant="quiet" className="discovery-ignore" disabled={busy}
                  aria-label={`忽略：${item.title}`} onClick={() => dismiss(item.id)}>忽略</Button>
              </div>
            </li>;
          })}</ul>
        </SidebarGroup>;
      })}
    </EnteringRail>
  );
}
