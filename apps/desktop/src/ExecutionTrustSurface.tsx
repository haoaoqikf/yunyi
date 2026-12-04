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
  request_revoke: "撤回全部授权",
  revoke_all: "确认撤回",
  cancel: "取消",
};

export function ExecutionTrustSurface({ surface, act, busy }: SurfaceBodyProps) {
  const { mode = "status", granted = {}, capabilities = [] } = surface.payload;
  return (
    <section aria-label={TITLES[mode]} className="surface-approval execution-trust">
      <h4>{TITLES[mode]}</h4>
      {mode === "status" && <p>{Object.keys(granted).length ? "已全局授权" : "未授权"}</p>}
      {mode === "revoke" ? (
        <p>云仪将阻止新的执行和后台采集，并尝试停止在途任务。已经发生的操作不会自动恢复。</p>
      ) : (
        <ul>
          {capabilities.map(({ id, label, description, version }) => (
            <li key={id}>
              <strong>{label}</strong> {description}
              {mode === "status" && (granted[id] === version ? " 已授权" : " 未覆盖")}
            </li>
          ))}
        </ul>
      )}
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
