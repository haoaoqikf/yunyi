import { Select } from "./design-system/components/FormControls";
import { Input } from "./design-system/components/Input";
import { Card } from "./design-system/components/Card";
import { useState } from "react";
import { KeyRound, Settings2 } from "lucide-react";
import { Button } from "./design-system/components/Button";
import type { SurfaceBodyProps } from "./SurfaceHost";

const STATES: Record<string, string> = {
  待确认: "等待你填写",
  已完成: "已配置",
  已取消: "已取消",
  已过期: "已过期",
};

const LABELS: Record<string, string> = {
  submit: "保存",
  cancel: "取消",
};

/** 配置实例的视图：值由界面直接提交核心，不经过模型。 */
export function ConfigSurface({ surface, act, busy, pendingAction }: SurfaceBodyProps) {
  const [value, setValue] = useState("");
  const form = surface.payload?.form_type ?? "text";
  const label = surface.payload?.label ?? "配置";
  const hint = surface.payload?.hint ?? "";
  const note = surface.payload?.note ?? "";
  const options = surface.payload?.options ?? [];
  const secret = form === "secret";
  const canSubmit = !busy && Boolean(value.trim())
    && surface.actions.some(action => action.id === "submit");
  const Icon = secret ? KeyRound : Settings2;
  const progress = surface.phase === "pending" && pendingAction
    ? pendingAction === "submit" ? "正在保存…" : "正在取消…"
    : null;

  function submit() {
    if (!canSubmit) return;
    void act("submit", { value, via: secret ? "secret" : "form" });
  }

  return (
    <Card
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
      <p className="surface-state" role="status">
        {progress ?? STATES[surface.state] ?? surface.state}
        {!progress && surface.outcome && surface.outcome !== STATES[surface.state] && (
          <small>{surface.outcome}</small>
        )}
      </p>
      {surface.actions.length > 0 && (
        <div className="surface-actions">
          {options.length ? (
            <Select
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
            </Select>
          ) : (
            <Input
              aria-label={label}
              type={secret ? "password" : "text"}
              autoComplete={secret ? "new-password" : "off"}
              placeholder={secret ? "填写后直接保存，不进入对话" : ""}
              value={value}
              disabled={busy}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={event => {
                // Enter may be confirming an IME candidate, not the configuration.
                if (!canSubmit || event.key !== "Enter" || event.repeat
                  || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                  || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                submit();
              }}
            />
          )}
          {surface.actions.map((action) => (
            <Button
              key={action.id}
              variant={action.style === "quiet" ? "quiet" : "default"}
              data-purpose={action.id === "submit" ? "commit" : undefined}
              disabled={busy || (action.id === "submit" && !canSubmit)}
              onClick={() => (action.id === "submit" ? submit() : void act(action.id))}
            >
              {LABELS[action.id] ?? action.id}
            </Button>
          ))}
        </div>
      )}
    </Card>
  );
}
