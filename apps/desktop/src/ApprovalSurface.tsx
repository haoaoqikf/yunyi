import { useState } from "react";
import { ShieldAlert, ShieldCheck, ShieldX } from "lucide-react";
import { call, type Surface } from "./client";

const labels: Record<string, string> = {
  待确认: "等待你的决定",
  允许: "已允许",
  拒绝: "已拒绝",
  已取消: "已取消",
  已中断: "已中断",
};

function describe(surface: Surface) {
  const value = surface.payload?.target;
  if (Array.isArray(value)) return value.filter(Boolean).join("，");
  return typeof value === "string" ? value : "";
}

export function ApprovalSurface({
  surface,
  run,
}: {
  surface: Surface;
  run: (fn: () => Promise<unknown>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const decided = surface.state !== "待确认";
  const Icon = !decided
    ? ShieldAlert
    : surface.state === "允许"
      ? ShieldCheck
      : ShieldX;

  function decide(allow: boolean) {
    setBusy(true);
    run(async () => {
      try {
        await call("surface.decide", { id: surface.id, allow });
      } finally {
        setBusy(false);
      }
    });
  }

  return (
    <section
      className="surface-approval"
      data-state={surface.state}
      aria-label="操作授权"
    >
      <h4>
        <Icon size={16} aria-hidden="true" />
        {surface.payload?.tool_name || "本地操作"}
      </h4>
      <p>{describe(surface) || "本地操作"}</p>
      <p className="surface-state">
        {labels[surface.state] ?? surface.state}
        {surface.outcome && surface.outcome !== labels[surface.state] && (
          <small>{surface.outcome}</small>
        )}
      </p>
      {surface.can_decide && (
        <div className="surface-actions">
          <button disabled={busy} onClick={() => decide(true)}>
            允许一次
          </button>
          <button disabled={busy} onClick={() => decide(false)}>
            拒绝
          </button>
        </div>
      )}
    </section>
  );
}
