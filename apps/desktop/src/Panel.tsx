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
import { buildChartData } from "./panel/chartData";
import { comparisonFrom } from "./panel/trendComparison";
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

function PanelShell({ part, messageId, block, expandable = true, publishFocus = true, preview = false, onSelect }: {
  part: Panel;
  messageId?: number;
  block?: number;
  expandable?: boolean;
  publishFocus?: boolean;
  preview?: boolean;
  onSelect?: (point: PanelSelection) => void;
}) {
  const { values, scope, changed, reset, selection, select, interaction } = usePanel();
  const expand = useContext(PanelExpandContext);
  const publish = usePanelFocus();
  const published = useRef(false);
  const handledInteraction = useRef(0);
  const isStatic = !part.state.length && !part.computed.length;
  const dense = part.layout.type === "diagram" && part.layout.flowLanes == null && part.layout.nodes.length > 8;
  const [showFull, setShowFull] = useState(false);
  const key = messageId !== undefined && messageId > 0 ? panelKey(messageId, part.title, block) : undefined;
  const opened = expand?.open;
  const shownInPreview = expandable && opened && key === panelKey(opened.messageId, opened.part.title, opened.block);
  const sideAction = expandable && expand && key !== undefined;
  const figure = part.layout.type === "chart" || part.layout.type === "diagram" ? part.layout : null;
  const figureVisible = figure !== null && !(dense && expandable && !showFull);
  const titleFallback = (isStatic || preview) && figureVisible && !figure.title ? part.title : undefined;
  const innerLabel = figureVisible && (figure.title === part.title || titleFallback !== undefined || (isStatic && figure.type === "chart"));
  const showPanelExpand = sideAction && !figureVisible;
  const expandPanel = useCallback(() => {
    if (expand && messageId !== undefined && messageId > 0) expand.show(part, messageId, block);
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
    if (!publishFocus || publish === null || messageId === undefined || messageId <= 0) return;
    if (handledInteraction.current === interaction) return;
    if (!changed && selection === null) {
      // 参数还在默认值且没有选中项时，不应把焦点挂在输入框上。
      handledInteraction.current = interaction;
      if (published.current) publish(null);
      published.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      handledInteraction.current = interaction;
      published.current = true;
      publish({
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
  }, [publishFocus, publish, messageId, block, part.title, values, metrics, selection, label, changed, interaction]);

  if (shownInPreview) {
    const brief = figure?.type === "chart" ? comparisonFrom(figure, buildChartData(figure, scope)) : null;
    const last = brief?.samples.at(-1);
    return <div className="panel-preview-stub">
      {brief && last && <div className="trend-result">
        <h2>{last.year} 年后，相差 <strong>{formatValue(last.primary - last.secondary, { style:"number", digits:2 })}</strong> {brief.unit}</h2>
        <p>{brief.primary} {formatValue(last.primary, { style:"number", digits:2 })} {brief.unit}，{brief.secondary} {formatValue(last.secondary, { style:"number", digits:2 })} {brief.unit}。</p>
      </div>}
      <Button variant="bare" className="preview-link" type="button" onClick={expandPanel}>
        <span>{part.title}</span><small>正在右侧查看</small>
      </Button>
    </div>;
  }
  return (
    <SelectionContext.Provider value={{ selection, select: point => { select(point); onSelect?.(point); } }}>
      <FigureActionsContext.Provider value={sideAction && figureVisible && key ? { show: expandPanel, key } : null}>
      <FigureTitleContext.Provider value={titleFallback}>
      <FigurePreviewContext.Provider value={preview && figure !== null}>
      <PanelPreviewContext.Provider value={preview}>
      <section className={isStatic ? "panel panel-inline" : "panel"} aria-label={part.title}>
        {(!innerLabel || showPanelExpand || !isStatic) && <header className="panel-head">
          {!innerLabel && <h3>{part.title}</h3>}
          <div className="panel-actions">
            {showPanelExpand && (
              <Button variant="bare"
                type="button"
                className="quiet" data-preview-trigger={key}
                onClick={expandPanel}
              >
                {expand.narrow ? "打开预览" : "在右侧打开"}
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
        <div className="panel-body">
          {dense && expandable && !showFull ? (
            <Button variant="bare" type="button" className="quiet" onClick={() => setShowFull(true)}>在对话中展开图</Button>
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
}: {
  part: Panel;
  messageId?: number;
  block?: number;
  side?: boolean;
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
      <PanelShell part={part} messageId={messageId} block={block} expandable={!side} publishFocus={!side} preview={side} onSelect={onSelect} />
    </PanelRuntimeProvider>
    </DiagramProgress.Provider>
  );
}
