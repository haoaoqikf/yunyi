import type { SurfaceBodyProps } from "./SurfaceHost";
import { Button } from "./design-system/components/Button";

const TITLES = {
  grant: "授权云仪使用全部功能",
  status: "当前执行授权",
  revoke: "撤回全部授权",
};

const LABELS: Record<string, string> = {
  grant_all: "永久授权全部功能",
  cancel_task: "取消任务",
  revoke_all: "确认撤回",
  cancel: "取消",
};

export function ExecutionTrustSurface({ surface, act, busy, pendingAction }: SurfaceBodyProps) {
  const { mode = "status", granted = {}, capabilities = [] } = surface.payload;
  const covered = capabilities.filter(({id, version}) => granted[id] === version).length;
  const authorized = covered > 0 && covered === capabilities.length;
  const coverageLabel = authorized ? "已全局授权" : covered ? "部分已授权" : "未授权";
  return (
    <section aria-label={TITLES[mode]} className="surface-approval execution-trust">
      <h4>{TITLES[mode]}</h4>
      {mode === "status" && <p className="execution-trust-state"
        data-authorized={authorized}>{coverageLabel}</p>}
      {mode === "revoke" ? (
        <p>云仪将阻止新的本地执行和已授权的后台任务，并尝试停止在途执行。已经发生的操作不会自动恢复。</p>
      ) : (
        <ul className="execution-trust-scope" aria-label="授权范围">
          {capabilities.map(({ id, label, description, version }) => (
            <li key={id}>
              <div className="execution-trust-capability">
                <strong>{label}</strong>
                {mode === "status" && <small>{granted[id] === version ? "已授权" : "未覆盖"}</small>}
              </div>
              <p>{description}</p>
            </li>
          ))}
        </ul>
      )}
      {mode !== "status" && surface.phase === "pending" && (pendingAction
        ? <p role="status">正在提交授权决定…</p>
        : <p>15 分钟内未确认，此请求自动过期。</p>)}
      {surface.outcome && <p>{surface.outcome}</p>}
      <div className="surface-actions">
        {surface.actions.map(({ id }) => (
          <Button key={id} disabled={busy} onClick={() => void act(id)}>
            {LABELS[id]}
          </Button>
        ))}
      </div>
    </section>
  );
}
