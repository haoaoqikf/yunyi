import type { SurfaceBodyProps } from "./SurfaceHost";
import { Button } from "./design-system/components/Button";

const TITLES = {
  grant: "授权云仪使用全部功能",
  status: "当前执行授权",
  revoke: "撤回全部授权",
  discovery_grant: "开启主动探索",
};

const LABELS: Record<string, string> = {
  grant_all: "永久授权全部功能",
  cancel_task: "取消任务",
  revoke_all: "确认撤回",
  cancel: "取消",
  allow_discovery: "允许主动探索",
  skip_discovery: "暂不开启",
};

export function ExecutionTrustSurface({ surface, act, busy }: SurfaceBodyProps) {
  const { mode = "status", granted = {}, capabilities = [], provider_name } = surface.payload;
  const authorized = Object.keys(granted).length > 0;
  return (
    <section aria-label={TITLES[mode]} className="surface-approval execution-trust">
      <h4>{TITLES[mode]}</h4>
      {mode === "status" && <p className="execution-trust-state"
        data-authorized={authorized}>{authorized ? "已全局授权" : "未授权"}</p>}
      {mode === "discovery_grant" ? (
        <p>云仪会在后台把必要的目标和任务摘要交给 {provider_name} 的当前模型，用来判断是否值得查找公开资料。不附带完整聊天记录、文件或凭据。可随时说「关闭主动探索」。</p>
      ) : mode === "revoke" ? (
        <p>云仪将阻止新的执行和后台采集，并尝试停止在途任务。已经发生的操作不会自动恢复。</p>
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
      {mode !== "status" && surface.phase === "pending" && <p>15 分钟内未确认，此请求自动过期。</p>}
      {surface.outcome && <p>{surface.outcome}</p>}
      <div className="surface-actions">
        {surface.actions.map(({ id, style }) => (
          <Button key={id} disabled={busy}
            variant={mode === "discovery_grant" && style === "quiet" ? "quiet" : "default"}
            onClick={() => void act(id)}>
            {LABELS[id]}
          </Button>
        ))}
      </div>
    </section>
  );
}
