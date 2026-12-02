import { useState } from "react";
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
    <section aria-label="记忆候选">
      <p>{categories[category] ?? category} · {String(surface.payload.scope ?? "全局")}</p>
      <p>{rule}</p>
      <p>{String(surface.payload.reason ?? "")}</p>
      {canEdit && (
        <label>
          修改候选内容
          <textarea maxLength={500} value={draft} onChange={(event) => setDraft(event.target.value)} />
        </label>
      )}
      {surface.actions.map(({ id }) => (
        <button key={id} type="button" disabled={busy || (id === "edit" && !draft.trim())}
          onClick={() => void act(id, id === "edit" ? { value: draft } : undefined)}>
          {labels[id] ?? id}
        </button>
      ))}
      {surface.outcome && <p>{surface.outcome}</p>}
    </section>
  );
}
