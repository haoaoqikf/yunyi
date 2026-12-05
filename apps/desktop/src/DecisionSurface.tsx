import { Button } from "./design-system/components/Button";
import { Card } from "./design-system/components/Card";
import type { SurfaceBodyProps } from "./SurfaceHost";

export function DecisionSurface({ surface, act, busy }: SurfaceBodyProps) {
  const { title, target, workdir, preview, choices = [] } = surface.payload;
  return (
    <Card className="surface-approval" aria-label="任务决策">
      <h4>{title}</h4>
      {workdir && <p>{workdir}</p>}
      {Array.isArray(target) && surface.origin === "high-impact" ? (
        <ul>{target.map((line, index) => <li key={index}>{line}</li>)}</ul>
      ) : target && <p>{Array.isArray(target) ? target.join("，") : target}</p>}
      {preview !== undefined && preview !== null && <pre className="code-view">{preview}</pre>}
      {surface.outcome && <p className="surface-state">{surface.outcome}</p>}
      <div className="surface-actions">
        {surface.actions.map(({ id }, index) => (
          <Button key={id} disabled={busy} onClick={() => void act(id)}>
            {choices[index]}
          </Button>
        ))}
      </div>
    </Card>
  );
}
