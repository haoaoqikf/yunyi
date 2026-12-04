import { lazy, Suspense } from "react";
import type { ReplyComponent } from "./client";

const PanelCard = lazy(() =>
  import("./Panel").then((module) => ({ default: module.PanelCard })),
);

export function ReplyCard({ part, messageId, block }: {
  part: ReplyComponent; messageId?: number; block?: number;
}) {
  if (part.type !== "panel") return null;
  return (
    <Suspense fallback={<p className="panel-note">正在加载图形…</p>}>
      <PanelCard part={part} messageId={messageId} block={block} />
    </Suspense>
  );
}
