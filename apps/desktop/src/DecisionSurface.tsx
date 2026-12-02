import type { SurfaceBodyProps } from "./SurfaceHost";

export function DecisionSurface({ surface, act, busy }: SurfaceBodyProps) {
  const { title, target, workdir, choices = [] } = surface.payload;
  return (
    <section className="surface-approval" aria-label="任务决策">
      <h4>{title}</h4>
      {workdir && <p>{workdir}</p>}
      {target && <p>{Array.isArray(target) ? target.join("，") : target}</p>}
      {surface.outcome && <p className="surface-state">{surface.outcome}</p>}
      <div className="surface-actions">
        {surface.actions.map(({ id }, index) => (
          <button key={id} type="button" disabled={busy} onClick={() => void act(id)}>
            {choices[index]}
          </button>
        ))}
      </div>
    </section>
  );
}
