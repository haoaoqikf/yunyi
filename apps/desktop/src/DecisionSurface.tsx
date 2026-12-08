import { Button } from "./design-system/components/Button";
import { Card } from "./design-system/components/Card";
import type { SurfaceBodyProps } from "./SurfaceHost";

export function DecisionSurface({ surface, act, busy, pendingAction }: SurfaceBodyProps) {
  const { title, target, workdir, preview, choices = [] } = surface.payload;
  const modal = surface.container === "modal" && surface.phase === "pending";
  return (
    <Card className="surface-approval surface-decision" aria-label="任务决策">
      <h4>{title}</h4>
      {Array.isArray(target) && surface.origin === "high-impact" ? (
        <ul>{target.map((line, index) => <li key={index}>{line}</li>)}</ul>
      ) : target && <p className="decision-target">{Array.isArray(target) ? target.join("，") : target}</p>}
      {workdir && <p className="decision-workdir">{workdir}</p>}
      {preview !== undefined && preview !== null && <pre className="code-view">{preview}</pre>}
      <p className="surface-state" role="status">
        {surface.phase === "pending" && pendingAction ? "正在提交决定…" : surface.outcome}
      </p>
      <div className="surface-actions">
        {surface.actions.map(({ id, style }, index) => (
          <Button key={id} variant={modal && style === "quiet" ? "quiet" : "default"} disabled={busy} onClick={() => void act(id)}>
            {choices[index]}
          </Button>
        ))}
      </div>
    </Card>
  );
}
