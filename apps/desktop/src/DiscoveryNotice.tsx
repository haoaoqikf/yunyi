import type { DiscoveryItem } from "./contracts/conversation";
import { useEffect, useRef, useState } from "react";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { DISCOVERY_NOTICE_MS } from "./useDiscoveryNotice";

export function DiscoveryNotice({ items, count, onClose, onOpen }: {
  items: readonly DiscoveryItem[];
  count: number;
  onClose: () => void;
  onOpen: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [insideFocus, setInsideFocus] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const lead = items[0];
  const batch = JSON.stringify(items.map(item => item.id));
  useEffect(() => {
    if (hovered || insideFocus) return;
    const timer = window.setTimeout(onClose, DISCOVERY_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [batch, hovered, insideFocus, onClose]);
  if (!lead) return null;
  return <section className="discovery-notice" aria-label="新发现"
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocus={event => {
      const previous = event.relatedTarget;
      if (!event.currentTarget.contains(previous)) {
        returnFocus.current = previous instanceof HTMLElement ? previous : null;
      }
      setInsideFocus(true);
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setInsideFocus(false); }}>
    <header className="discovery-notice-header">
      <span>发现 · {items.length} 条新推荐</span>
      <Button className="discovery-notice-close" variant="quiet" aria-label="关闭发现提示" onClick={() => {
        // Only an explicit dismissal returns focus; timed removal must not steal it.
        if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
        onClose();
      }}>
        <Icon name="close" size="small" />
      </Button>
    </header>
    <div className="discovery-notice-copy" role="status">
      <h2>{lead.title}</h2>
      <p>{lead.reason}</p>
    </div>
    <Button className="discovery-notice-action" variant="quiet" onClick={onOpen}>查看 {count} 条发现</Button>
  </section>;
}
