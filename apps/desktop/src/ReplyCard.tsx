import { lazy, Suspense } from "react";
import type { ReplyComponent } from "./client";

// Inline and preview must share the same resolved lazy component.
export const LazyPanelCard = lazy(() =>
  import("./Panel").then((module) => ({ default: module.PanelCard })),
);

export function ReplyCard({ part, messageId, block, inProgress }: {
  part: ReplyComponent; messageId?: number; block?: number; inProgress?: boolean;
}) {
  if (part.type !== "panel") return null;
  return (
    <Suspense fallback={<p className="panel-note">正在加载图形…</p>}>
      <LazyPanelCard part={part} messageId={messageId} block={block} inProgress={inProgress} />
    </Suspense>
  );
}
