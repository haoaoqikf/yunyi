import { Card } from "./design-system/components/Card";
import { useState } from "react";
import { Textarea } from "./design-system/components/Textarea";
import { Button } from "./design-system/components/Button";
import type { SurfaceBodyProps } from "./SurfaceHost";

const categories: Record<string, string> = {
  background: "背景", preference: "偏好", goal: "目标", habit: "习惯",
};
const labels: Record<string, string> = {
  accept: "保存原文", edit: "保存修改", reject: "拒绝",
};

export function MemoryCandidateSurface({ surface, act, busy }: SurfaceBodyProps) {
  const rule = String(surface.payload.rule ?? "");
  const [draft, setDraft] = useState(rule);
  const canEdit = surface.actions.some(({ id }) => id === "edit");
  const category = String(surface.payload.category ?? "");
  return (
    <Card className="surface-memory" aria-label="记忆候选">
      <h4 className="ds-surface-title">记忆候选</h4>
      <p>{categories[category] ?? category} · {String(surface.payload.scope ?? "全局")}</p>
      <p>{rule}</p>
      <p>{String(surface.payload.reason ?? "")}</p>
      {canEdit && (
        <label>
          修改候选内容
          <Textarea maxLength={500} value={draft} onChange={(event) => setDraft(event.target.value)} />
        </label>
      )}
      <div className="surface-actions">
        {surface.actions.map(({ id }) => (
          <Button key={id} variant={id === "reject" ? "quiet" : "default"} disabled={busy || (id === "edit" && !draft.trim())}
            onClick={() => void act(id, id === "edit" ? { value: draft } : undefined)}>
            {labels[id] ?? id}
          </Button>
        ))}
      </div>
      {surface.outcome && <p>{surface.outcome}</p>}
    </Card>
  );
}
