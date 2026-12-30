import type { TimelineData, ChatMessage, Surface } from "../contracts/conversation";
import { Disclosure } from "../design-system/components/Disclosure";
import { useEffect, useState } from "react";
import { requiresDecision } from "../surfaceState";
import { Button } from "../design-system/components/Button";

export function PendingDecisions({
  thread, data, reading, visible, startupDecision, clearStartup, openModal, locate,
}: {
  thread: React.RefObject<HTMLElement | null>;
  data: TimelineData;
  reading: readonly ChatMessage[];
  visible: boolean;
  startupDecision?: Surface;
  clearStartup: () => void;
  openModal: (surface: Surface) => void;
  locate: (id: number) => void;
}) {
  const [visiblePending, setVisiblePending] = useState<ReadonlySet<string>>(new Set());
  const [waitingOpen, setWaitingOpen] = useState(false);
  const [pendingDestination, setPendingDestination] = useState<string | null>(null);
  useEffect(() => {
    if (!visible || !thread.current || typeof IntersectionObserver === "undefined") return;
    const seen = new Set<string>();
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!active) return;
      for (const { isIntersecting, target } of entries) {
        const id = (target as HTMLElement).dataset.pendingSurface!;
        if (isIntersecting) seen.add(id);
        else seen.delete(id);
      }
      setVisiblePending(new Set(seen));
    }, { root: thread.current });
    for (const node of thread.current.querySelectorAll("[data-pending-surface]")) observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [data.surfaces, reading, visible, thread]);

  useEffect(() => {
    if (pendingDestination === null || !visible) return;
    const destination = document.getElementById("pending-" + pendingDestination);
    if (!destination) return;
    destination.scrollIntoView({ block: "center" });
    destination.focus({ preventScroll: true });
    setPendingDestination(null);
  }, [pendingDestination, data.surfaces, reading, visible]);

  const waiting = (data.surfaces ?? []).filter(
    (surface) => requiresDecision(surface) && !visiblePending.has(surface.id),
  );
  return <>
    {startupDecision && <section className="startup-attention" aria-label="待确认事项">
      <div><strong>有一项操作等你确认</strong><p>打开后可以核对内容，再决定是否继续。</p></div>
      <Button variant="quiet" onClick={() => {
        clearStartup();
        if (startupDecision.container === "modal") openModal(startupDecision);
        else if (startupDecision.message !== null) {
          locate(startupDecision.message); setPendingDestination(startupDecision.id);
        }
      }}>查看待确认</Button>
    </section>}
    {waiting.length > 0 && (
      <Disclosure className="surface-notice" open={waitingOpen} onOpenChange={setWaitingOpen} label={`${waiting.length} 项等待你的确认`}>
        <ul>
          {waiting.map((surface) => (
            <li key={surface.id}>
              <Button variant="bare" type="button" onClick={() => {
                if (surface.message !== null) locate(surface.message);
                setPendingDestination(surface.id);
                setWaitingOpen(false);
              }}>
                {surface.payload.label || surface.payload.target
                  || data.messages.find((message) => message.id === surface.message)?.body
                  || surface.payload.tool_name || surface.state}
              </Button>
            </li>
          ))}
        </ul>
      </Disclosure>
    )}
  </>;
}
