import type { ReplyComponent } from "./contracts/panel";
import { lazy, Suspense, useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PanelExpandContext, panelKey } from "./panel/expand";
import { Button } from "./design-system/components/Button";
import { SharedPeriodContext } from "./panel/sharedPeriod";

// Inline and preview must share the same resolved lazy component.
export const LazyPanelCard = lazy(() =>
  import("./Panel").then((module) => ({ default: module.PanelCard })),
);

export function ReplyCard({ part, messageId, block, inProgress }: {
  part: ReplyComponent; messageId?: number; block?: number; inProgress?: boolean;
}) {
  const manager = useContext(PanelExpandContext);
  const period = useContext(SharedPeriodContext);
  const inline = useRef<HTMLDivElement>(null);
  const [host] = useState(() => typeof document !== "undefined" ? document.createElement("div") : null);
  const key = part.type === "panel" && messageId && messageId > 0 ? panelKey(messageId, part.title, block) : null;
  const open = manager?.open;
  const expanded = Boolean(open && key === panelKey(open.messageId, open.part.title, open.block));
  const target = expanded ? manager?.outlet : undefined;
  useLayoutEffect(() => {
    const destination = target ?? inline.current;
    if (host && destination && host.parentElement !== destination) {
      host.className = "panel-mount";
      destination.appendChild(host);
    }
    // The portal container is the same node in both positions. React only
    // disposes its children when this actual message/block leaves the timeline.
    return () => { if (host?.parentElement === destination) host?.remove(); };
  }, [host, target]);
  if (part.type !== "panel") return null;
  const content = <Suspense fallback={<p className="panel-note">正在加载图形…</p>}>
    <LazyPanelCard part={part} messageId={messageId} block={block} inProgress={inProgress} boundPeriod={Boolean(period)} />
  </Suspense>;
  return <>
    <div className="panel-inline-anchor" ref={inline} />
    {expanded && messageId && <Button variant="bare" className="preview-link" type="button"
      onClick={() => manager?.show(part, messageId, block)} data-preview-trigger={key ?? undefined}>
      <span>{part.title}</span><small>已展开</small>
    </Button>}
    {host ? createPortal(content, host) : content}
  </>;
}
