import { Card } from "./design-system/components/Card";
import { ShieldAlert, ShieldCheck, ShieldX } from "lucide-react";
import { Button } from "./design-system/components/Button";
import { executorLabel } from "./AcpTaskControls";
import type { SurfaceBodyProps } from "./SurfaceHost";

const STATES: Record<string, string> = {
  待确认: "等待你的决定",
  允许: "已允许",
  拒绝: "已拒绝",
  已取消: "已取消",
  已中断: "已中断",
};

/** 动作文案属于视图；核心只给动作标识与视觉语气。 */
const LABELS: Record<string, string> = {
  allow: "允许一次",
  deny: "拒绝",
};

const TONES: Record<string, string | undefined> = {
  primary: undefined,
  danger: "danger",
  quiet: "quiet",
};

function describe(surface: SurfaceBodyProps["surface"]) {
  const value = surface.payload?.target;
  if (Array.isArray(value)) return value.filter(Boolean).join("，");
  return typeof value === "string" ? value : "";
}

export function ApprovalSurface({ surface, act, busy }: SurfaceBodyProps) {
  const Icon =
    surface.phase === "pending"
      ? ShieldAlert
      : surface.state === "允许"
        ? ShieldCheck
        : ShieldX;

  const executor = surface.payload?.executor;
  const target = describe(surface);
  return (
    <Card
      className="surface-approval"
      data-state={surface.state}
      aria-label="操作授权"
    >
      <h4>
        <Icon size={16} aria-hidden="true" />
        {surface.payload?.tool_name || "本地操作"}
      </h4>
      {executor && <p className="surface-state">请求来源：{executorLabel(executor)}</p>}
      <p>{target || (executor ? "执行器未提供具体操作目标。" : "本地操作")}</p>
      <p className="surface-state">
        {STATES[surface.state] ?? surface.state}
        {surface.outcome && surface.outcome !== STATES[surface.state] && (
          <small>{surface.outcome}</small>
        )}
      </p>
      {surface.actions.length > 0 && (
        <div className="surface-actions">
          {surface.actions.map((action, index) => (
            <Button
              key={action.id}
              className={TONES[action.style]}
              disabled={busy}
              onClick={() => void act(action.id)}
            >
              {surface.payload.executor_options?.[index]?.label ?? LABELS[action.id] ?? action.id}
            </Button>
          ))}
        </div>
      )}
    </Card>
  );
}
