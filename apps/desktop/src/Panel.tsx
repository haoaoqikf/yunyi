/** 面板外壳：标题、重置、脚注，以及焦点上送。 */

import { useEffect, useMemo, useState } from "react";
import type { Panel, PanelFocus, PanelNode } from "./client";
import { evaluate } from "./panel/expr";
import { usePanelFocus } from "./panel/focus";
import { formatValue } from "./panel/format";
import { PanelNodeView } from "./panel/nodes";
import { PanelRuntimeProvider, usePanel } from "./panel/runtime";
import { SelectionContext, type PanelSelection } from "./panel/selection";

function collectMetrics(
  node: PanelNode,
  scope: Record<string, number | boolean | null>,
  out: PanelFocus["metrics"],
) {
  if (out.length >= 6) return;
  if (node.type === "metric") {
    const value =
      typeof node.value === "number"
        ? node.value
        : evaluate(node.value.ast, scope);
    out.push({ label: node.label, text: formatValue(value, node.format) });
  }
  if ("children" in node) {
    for (const child of node.children) collectMetrics(child, scope, out);
  }
}

function buildLabel(
  part: Panel,
  values: Record<string, number | boolean>,
  selection: PanelSelection | null,
) {
  const pieces = part.state.slice(0, 3).map((declaration) => {
    const unit =
      declaration.unit && !declaration.format ? ` ${declaration.unit}` : "";
    return `${declaration.label} ${formatValue(values[declaration.name], declaration.format)}${unit}`;
  });
  const suffix = selection ? `（已选 ${selection.label}）` : "";
  return `${part.title}：${pieces.join("、")}${suffix}`.slice(0, 240);
}

function PanelShell({ part, messageId }: { part: Panel; messageId?: number }) {
  const { values, scope, changed, reset } = usePanel();
  const [selection, setSelection] = useState<PanelSelection | null>(null);
  const publish = usePanelFocus();
  const metrics = useMemo(() => {
    const collected: PanelFocus["metrics"] = [];
    collectMetrics(part.layout, scope, collected);
    return collected;
  }, [part, scope]);
  const label = useMemo(
    () => buildLabel(part, values, selection),
    [part, values, selection],
  );
  useEffect(() => {
    if (publish === null || messageId === undefined || messageId <= 0) return;
    if (!changed && selection === null) {
      // 参数还在默认值且没有选中项时，不应把焦点挂在输入框上。
      publish(null);
      return;
    }
    const timer = window.setTimeout(() => {
      publish({
        message: messageId,
        title: part.title,
        state: values,
        metrics,
        selection: selection ?? undefined,
        label,
      });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [publish, messageId, part.title, values, metrics, selection, label, changed]);

  return (
    <SelectionContext.Provider value={{ selection, select: setSelection }}>
      <section className="panel" aria-label={part.title}>
        <header className="panel-head">
          <h3>{part.title}</h3>
          <button
            type="button"
            className="quiet panel-reset"
            onClick={() => {
              reset();
              setSelection(null);
            }}
          >
            重置参数
          </button>
        </header>
        <div className="panel-body">
          <PanelNodeView node={part.layout} path="" />
        </div>
        {selection && (
          <p className="panel-selection" aria-live="polite">
            已选：{selection.label}
          </p>
        )}
        {part.note && <p className="panel-note">{part.note}</p>}
      </section>
    </SelectionContext.Provider>
  );
}

export function PanelCard({
  part,
  messageId,
}: {
  part: Panel;
  messageId?: number;
}) {
  return (
    <PanelRuntimeProvider panel={part}>
      <PanelShell part={part} messageId={messageId} />
    </PanelRuntimeProvider>
  );
}
