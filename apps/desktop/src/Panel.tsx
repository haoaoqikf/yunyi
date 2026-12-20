import { ActionMenu } from "./design-system/components/ActionMenu";
import { Button } from "./design-system/components/Button";
import { Disclosure } from "./design-system/components/Disclosure";
/** 面板外壳：标题、重置、脚注，以及焦点上送。 */

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Panel, PanelFocus, PanelNode } from "./client";
import { evaluate } from "./panel/expr";
import { PanelExpandContext, panelKey } from "./panel/expand";
import { usePanelFocus } from "./panel/focus";
import { formatValue } from "./panel/format";
import { DiagramProgress, FigureActionsContext, FigureTitleContext, FigurePreviewContext, PanelPreviewContext } from "./panel/figureActions";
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
  values: Record<string, number | boolean>,
  selection: PanelSelection | null,
) {
  const pieces = part.state.slice(0, 3).map((declaration) => {
    const unit =
      declaration.unit && !declaration.format ? ` ${declaration.unit}` : "";
    return `${declaration.label} ${formatValue(values[declaration.name], declaration.format)}${unit}`;
  });
  const suffix = selection ? `（已选 ${selection.label}）` : "";
  return `${part.title}${pieces.length ? "：" + pieces.join("、") : ""}${suffix}`.slice(0, 240);
}

function PanelShell({ part, messageId, block, expandable = true, publishFocus = true, preview = false, onSelect, inProgress }: {
  part: Panel;
  messageId?: number;
  block?: number;
  expandable?: boolean;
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
  const dense = part.layout.type === "diagram" && part.layout.flowLanes == null && part.layout.nodes.length > 8;
  const [showFull, setShowFull] = useState(false);
  const inlineDiagram = useRef<HTMLDivElement>(null);
  const key = messageId !== undefined && messageId > 0 ? panelKey(messageId, part.title, block) : undefined;
  const opened = expand?.open;
  const expanded = preview || Boolean(opened && key === panelKey(opened.messageId, opened.part.title, opened.block));
  const canExpand = expandable && !expanded && expand && key !== undefined;
  const figure = part.layout.type === "chart" || part.layout.type === "diagram" ? part.layout : null;
  const figureVisible = figure !== null && !(dense && !expanded && !showFull);
  const titleFallback = (isStatic || expanded) && figureVisible && !figure.title ? part.title : undefined;
  const innerLabel = figureVisible && (figure.title === part.title || titleFallback !== undefined || (isStatic && figure.type === "chart"));
  const rootGroup = part.layout.type === "group" ? part.layout : null;
  const groupOwnsTitle = rootGroup?.title === part.title;
  const showPanelExpand = canExpand && !figureVisible
    && !(rootGroup && rootGroup.children.every(child => child.type === "text"))
    && !(part.layout.type === "row" && part.layout.children.every(child =>
      child.type === "group" && child.children.every(item => item.type === "text")));
  const expandPanel = useCallback((trigger?: HTMLButtonElement | null) => {
    if (expand && messageId !== undefined && messageId > 0) expand.show(part, messageId, block, trigger);
  }, [expand, messageId, part, block]);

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
      <FigureActionsContext.Provider value={canExpand && figureVisible && key ? { show: expandPanel, key, label: figure?.type === "diagram" ? "展开图解" : "展开图表" } : null}>
      <FigureTitleContext.Provider value={titleFallback}>
      <FigurePreviewContext.Provider value={expanded && figure !== null}>
      <PanelPreviewContext.Provider value={expanded}>
      <section className={isStatic ? "panel panel-inline" : "panel"} aria-label={part.title}
        data-panel-composition={hasPanelComposition(part.layout) || undefined}
        data-panel-composition-pending={inProgress || undefined}
        data-card-subject={isStatic && ["chart","diagram","matrix","table","metric"].includes(part.layout.type) || undefined}>
        {((!innerLabel && !groupOwnsTitle) || showPanelExpand || !isStatic) && <header className="panel-head">
          {!innerLabel && !groupOwnsTitle && <h3>{part.title}</h3>}
          <div className="panel-actions">
            {showPanelExpand && figure?.type === "diagram" && <ActionMenu label="图形选项" previewKey={key}
              actions={[{id:"expand",label:"展开图解",run:expandPanel,transferFocus:true}]} />}
            {showPanelExpand && figure?.type !== "diagram" && (
              <Button variant="bare"
                type="button"
                className="quiet" data-preview-trigger={key}
                onClick={event => expandPanel(event.currentTarget)}
              >
                展开
              </Button>
            )}
            {!isStatic && <Button variant="bare"
              type="button"
              className="quiet panel-reset"
              onClick={reset}
            >
              重置参数
            </Button>}
          </div>
        </header>}
        <div className="panel-body" ref={inlineDiagram} tabIndex={dense ? -1 : undefined}
          role={dense ? "group" : undefined} aria-label={dense ? part.title : undefined}>
          {dense && !expanded && !showFull ? (
            <Button variant="bare" type="button" className="quiet" onClick={event => {
              if (event.detail === 0) inlineDiagram.current?.focus({preventScroll:true});
              setShowFull(true);
            }}>在对话中展开图</Button>
          ) : <PanelLayout root={part.layout} />}

        </div>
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
      </PanelPreviewContext.Provider>
      </FigurePreviewContext.Provider>
      </FigureTitleContext.Provider>
      </FigureActionsContext.Provider>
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
      <PanelShell part={part} messageId={messageId} block={block} expandable={!side} publishFocus={!side && !boundPeriod} preview={side} onSelect={onSelect} inProgress={inProgress} />
    </PanelRuntimeProvider>
    </DiagramProgress.Provider>
  );
}
