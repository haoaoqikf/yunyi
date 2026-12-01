import { useState } from "react";
import { KeyRound, Settings2 } from "lucide-react";
import { call, type Surface } from "./client";

const labels: Record<string, string> = {
  待确认: "等待你填写",
  已完成: "已配置",
  已取消: "已取消",
  已过期: "已过期",
};

/** 配置类交互实例：值由界面直接提交核心，不经过模型。 */
export function ConfigSurface({
  surface,
  run,
}: {
  surface: Surface;
  run: (fn: () => Promise<unknown>) => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const form = surface.payload?.form_type ?? "text";
  const label = surface.payload?.label ?? "配置";
  const hint = surface.payload?.hint ?? "";
  const note = surface.payload?.note ?? "";
  const options = surface.payload?.options ?? [];
  const done = surface.state !== "待确认";
  const Icon = form === "secret" ? KeyRound : Settings2;

  function submit() {
    if (busy || !value.trim()) return;
    setBusy(true);
    run(async () => {
      try {
        await call(form === "secret" ? "config.secret" : "config.submit", {
          id: surface.id,
          value,
        });
        setValue("");
      } finally {
        setBusy(false);
      }
    });
  }

  function cancel() {
    setBusy(true);
    run(async () => {
      try {
        await call("config.cancel", { id: surface.id });
      } finally {
        setBusy(false);
      }
    });
  }

  return (
    <section
      className="surface-config"
      data-state={surface.state}
      aria-label="配置"
    >
      <h4>
        <Icon size={16} aria-hidden="true" />
        {label}
      </h4>
      {hint && <p>{hint}</p>}
      {note && <p className="surface-note">{note}</p>}
      <p className="surface-state">
        {labels[surface.state] ?? surface.state}
        {surface.outcome && surface.outcome !== labels[surface.state] && (
          <small>{surface.outcome}</small>
        )}
      </p>
      {surface.can_decide && (
        <div className="surface-actions">
          {options.length ? (
            <select
              aria-label={label}
              value={value}
              disabled={busy}
              onChange={(e) => setValue(e.target.value)}
            >
              <option value="">请选择</option>
              {options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          ) : (
            <input
              aria-label={label}
              type={form === "secret" ? "password" : "text"}
              autoComplete={form === "secret" ? "new-password" : "off"}
              placeholder={form === "secret" ? "填写后直接保存，不进入对话" : ""}
              value={value}
              disabled={busy}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
          <button disabled={busy || !value.trim()} onClick={submit}>
            保存
          </button>
          <button className="quiet" disabled={busy} onClick={cancel}>
            取消
          </button>
        </div>
      )}
    </section>
  );
}
