import type { Panel, PanelFocus, PanelNode } from "./contracts/panel";
import { Button } from "./design-system/components/Button";
import { Disclosure } from "./design-system/components/Disclosure";
/** 面板外壳：标题、重置、脚注，以及焦点上送。 */

import { useContext, useEffect, useMemo, useRef } from "react";
import { evaluate } from "./panel/expr";
import { PanelExpandContext, panelKey } from "./panel/expand";
import { PanelActionContext, usePanelFocus } from "./panel/focus";
import { describeInput } from "./panel/controls";
import { formatValue } from "./panel/format";
import { DiagramProgress, FigureTitleContext, FigurePreviewContext } from "./panel/figureActions";
import { PanelLayout } from "./openui/PanelLayout";
import { hasPanelComposition } from "./openui/figureAnchors";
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

function selectedNode(root: PanelNode, path: string): PanelNode | undefined {
  let node: PanelNode | undefined = root;
  for (const index of path ? path.split(".") : []) {
    node = node && "children" in node ? node.children[Number(index)] : undefined;
  }
  return node;
}

function buildLabel(
  part: Panel,
  values: import("./panel/runtime").PanelValues,
  selection: PanelSelection | null,
) {
  const pieces = part.state.slice(0, 3).map((declaration) => {
    const unit =
      declaration.unit && !declaration.format ? ` ${declaration.unit}` : "";
    return `${declaration.label} ${describeInput(declaration, values[declaration.name])}${unit}`;
  });
  const suffix = selection ? `（已选 ${selection.label}）` : "";
  return `${part.title}${pieces.length ? "：" + pieces.join("、") : ""}${suffix}`.slice(0, 240);
}

function PanelShell({ part, messageId, block, publishFocus = true, preview = false, onSelect, inProgress }: {
  part: Panel;
  messageId?: number;
  block?: number;
  publishFocus?: boolean;
  preview?: boolean;
  inProgress?: boolean;
  onSelect?: (point: PanelSelection) => void;
}) {
  const { values, scope, changed, reset, selection, select, interaction } = usePanel();
  const expand = useContext(PanelExpandContext);
  const focus = usePanelFocus();
  const published = useRef(false);
  const handledInteraction = useRef(0);
  const isStatic = !part.state.length && !part.computed.length;
  const key = messageId !== undefined && messageId > 0 ? panelKey(messageId, part.title, block) : undefined;
  const opened = expand?.open;
  const expanded = preview || Boolean(opened && key === panelKey(opened.messageId, opened.part.title, opened.block));
  const figure = part.layout.type === "chart" || part.layout.type === "diagram" ? part.layout : null;
  const figureVisible = figure !== null;
  const titleFallback = (isStatic || expanded) && figureVisible && !figure.title ? part.title : undefined;
  const innerLabel = figureVisible && (figure.title === part.title || titleFallback !== undefined || (isStatic && figure.type === "chart"));
  const rootGroup = part.layout.type === "group" ? part.layout : null;
  const groupOwnsTitle = rootGroup?.title === part.title;
  const metrics = useMemo(() => {
    const collected: PanelFocus["metrics"] = [];
    collectMetrics(part.layout, scope, collected);
    return collected;
  }, [part, scope]);
  const label = useMemo(
    () => buildLabel(part, values, selection),
    [part, values, selection],
  );
  function action(kind: "apply" | "submit") {
    if (!publishFocus || !focus || messageId === undefined || messageId <= 0 || inProgress) return false;
    const next: PanelFocus = {
      message:messageId, block, title:part.title,state:values,metrics,label,
      selection:selection ? {path:selection.path,label:selection.label} : undefined,
    };
    if(kind==="submit") return focus.prepare?.(next) ?? false;
    focus.publish(next);
    return true;
  }
  useEffect(() => {
    if (!publishFocus || focus === null || messageId === undefined || messageId <= 0) return;
    if (handledInteraction.current === interaction.id || interaction.focusRevision !== focus.revision()) return;
    if (!changed && selection === null) {
      // 参数还在默认值且没有选中项时，不应把焦点挂在输入框上。
      handledInteraction.current = interaction.id;
      if (published.current) focus.publish(null);
      published.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      handledInteraction.current = interaction.id;
      // A clear or submit after the interaction wins, without altering the panel itself.
      if (interaction.focusRevision !== focus.revision()) return;
      published.current = true;
      focus.publish({
        message: messageId,
        block,
        title: part.title,
        state: values,
        metrics,
        selection: selection ? {path: selection.path, label: selection.label} : undefined,
        label,
      });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [publishFocus, focus, messageId, block, part.title, values, metrics, selection, label, changed, interaction]);

  return (
    <SelectionContext.Provider value={{ selection, select: point => { select(point); onSelect?.(point); } }}>
      <FigureTitleContext.Provider value={titleFallback}>
      <FigurePreviewContext.Provider value={expanded && figure !== null}>
      <section className={isStatic ? "panel panel-inline" : "panel"} aria-label={part.title}
        data-panel-composition={hasPanelComposition(part.layout) || undefined}
        data-panel-composition-pending={inProgress || undefined}
        data-card-subject={isStatic && ["chart","diagram","matrix","table","metric"].includes(part.layout.type) || undefined}>
        {((!innerLabel && !groupOwnsTitle) || !isStatic) && <header className="panel-head">
          {!innerLabel && !groupOwnsTitle && <h3>{part.title}</h3>}
          <div className="panel-actions">
            {!isStatic && <Button variant="bare"
              type="button"
              className="quiet panel-reset"
              onClick={reset}
            >
              重置参数
            </Button>}
          </div>
        </header>}
        <PanelActionContext.Provider value={action}><div className="panel-body"><PanelLayout root={part.layout} /></div></PanelActionContext.Provider>
        {selection && selectedNode(part.layout, selection.path)?.type !== "chart" && (
          <p className="panel-selection" aria-live="polite">
            已选：{selection.label}
          </p>
        )}
        {part.note && (
          <Disclosure className="panel-note" label={<>查看说明</>}>
            <p>{part.note}</p>
          </Disclosure>
        )}
      </section>
      </FigurePreviewContext.Provider>
      </FigureTitleContext.Provider>
    </SelectionContext.Provider>
  );
}

export function PanelCard({
  part,
  messageId,
  block,
  side = false,
  inProgress = false,
  onSelect,
  boundPeriod = false,
}: {
  part: Panel;
  messageId?: number;
  block?: number;
  side?: boolean;
  boundPeriod?: boolean;
  inProgress?: boolean;
  onSelect?: (point: PanelSelection) => void;
}) {
  const storageKey =
    messageId !== undefined && messageId > 0
      ? panelKey(messageId, part.title, block)
      : undefined;
  return (
    <DiagramProgress.Provider value={inProgress}>
    <PanelRuntimeProvider panel={part} storageKey={storageKey}>
      <PanelShell part={part} messageId={messageId} block={block} publishFocus={!side && !boundPeriod} preview={side} onSelect={onSelect} inProgress={inProgress} />
    </PanelRuntimeProvider>
    </DiagramProgress.Provider>
  );
}
