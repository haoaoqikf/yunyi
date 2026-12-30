import type { PanelNode, PanelStateDecl } from "../contracts/panel";
/** 面板节点视图：布局、信息、表格与输入；类型由核心登记表约束。 */

import { lazy, Suspense, useEffect, useState } from "react";
import { CheckField, NumberInput, Select } from "../design-system/components/FormControls";
import { ToggleInput, Disclosures } from "../design-system/components/PanelControls";
import { ChoiceGroup, ExtendedControl, ControlButton } from "./ControlNode";
import { filterRows, filterChart, describeInput } from "./controls";
import { PanelImage, PanelHtml } from "./media";
import { ContentIcon } from "../design-system/icons/ContentIcon";
import { Icon } from "../design-system/icons/Icon";
import { textStyleAttributes } from "../design-system/textStyle";
import { ContentMeasure } from "../design-system/components/ContentMeasure";
import { Slider } from "../design-system/components/Slider";
import { MatrixView } from "./MatrixView";
import { SortableTable } from "../Table";
import { formatValue } from "./format";
import { usePanel, usePanelValue } from "./runtime";
import { useSelection } from "./selection";

const PanelChartNode = lazy(() => import("./ChartNode").then((m) => ({ default: m.PanelChartNode })));
const FlowDiagram = lazy(() => import("./FlowDiagram"));
const DiagramView = lazy(() => import("./DiagramNode").then((m) => ({ default: m.DiagramView })));

type BoundNode = Extract<
  PanelNode,
  { type: "slider" | "number" | "select" | "toggle" }
>;

function inRange(value: number, decl: PanelStateDecl) {
  if (typeof decl.min === "number" && value < decl.min) return false;
  if (typeof decl.max === "number" && value > decl.max) return false;
  return true;
}

function NumberField({
  decl,
  value,
  change,
}: {
  decl: PanelStateDecl;
  value: number;
  change: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);
  const parsed = Number(draft);
  const invalid =
    draft.trim() === "" || !Number.isFinite(parsed) || !inRange(parsed, decl);
  return (
    <label className="panel-input">
      <span className="panel-input-label">{decl.label}</span>
      <span className="panel-number">
        <NumberInput
          aria-label={decl.label}
          value={draft}
          min={typeof decl.min==="number"?decl.min:undefined}
          max={typeof decl.max==="number"?decl.max:undefined}
          step={decl.step ?? "any"}
          aria-invalid={invalid}
          onChange={(event) => {
            const text = event.currentTarget.value;
            setDraft(text);
            const next = Number(text);
            if (text.trim() !== "" && Number.isFinite(next) && inRange(next, decl)) {
              change(next);
            }
          }}
          onBlur={() => {
            if (invalid) setDraft(String(value));
          }}
        />
        {decl.unit && <span className="panel-unit">{decl.unit}</span>}
      </span>
      {invalid && (
        <span className="panel-hint">
          请输入 {decl.min ?? "—"} 至 {decl.max ?? "—"}
        </span>
      )}
    </label>
  );
}

function BoundInput({ node }: { node: BoundNode }) {
  const { values, set, declaration } = usePanel();
  const decl = declaration(node.bind);
  if (!decl) return null;
  const value = values[decl.name];
  if (node.type === "toggle") {
    if (node.variant==="checkbox") return <CheckField checked={value===true} onChange={e=>set(decl.name,e.currentTarget.checked)}>{decl.label}</CheckField>;
    return <ToggleInput label={decl.label} checked={value === true} change={(next) => set(decl.name, next)} />;
  }
  const number = typeof value === "number" ? value : 0;
  if (node.type === "select") {
    if(node.variant==="radio"||node.variant==="segmented")return <ChoiceGroup decl={decl} value={number} variant={node.variant} change={v=>set(decl.name,v)}/>;
    return <label className="panel-input">
      <span className="panel-input-label">{decl.label}</span>
      <Select value={number} onChange={event => set(decl.name, Number(event.currentTarget.value))}>
        {(decl.options ?? []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </Select>
    </label>;
  }
  if (node.type === "number") {
    return <NumberField decl={decl} value={number} change={(next) => set(decl.name, next)} />;
  }
  const minimum = typeof decl.min==="number"?decl.min:0;
  const maximum = typeof decl.max==="number"?decl.max:100;
  return (
    <div className="panel-input">
      <span className="panel-input-label">
        {decl.label}
        <strong>
          {formatValue(number, decl.format)}
          {decl.unit ? ` ${decl.unit}` : ""}
        </strong>
      </span>
      <Slider
        label={decl.label}
        min={minimum}
        max={maximum}
        step={decl.step ?? 1}
        value={number}
        valueText={`${formatValue(number, decl.format)}${decl.unit ? " " + decl.unit : ""}`}
        change={(next) => set(decl.name, next)}
      />
    </div>
  );
}

function MetricView({ node }: { node: Extract<PanelNode, { type: "metric" }> }) {
  const value = usePanelValue(node.value);
  return (
    <div className="panel-metric" data-tone={node.tone ?? "normal"}>
      <span className="panel-metric-label">{node.label}</span>
      <output className="panel-metric-value">{formatValue(value, node.format)}</output>
      {node.unit && <span className="panel-unit">{node.unit}</span>}
    </div>
  );
}

function ProgressView({ node }: { node: Extract<PanelNode, { type: "progress" }> }) {
  const value = usePanelValue(node.value);
  const max = usePanelValue(node.max ?? 1);
  const high = typeof max === "number" && max > 0 ? max : 1;
  const ratio =
    typeof value === "number" ? Math.min(1, Math.max(0, value / high)) : 0;
  return (
    <label className="panel-progress">
      <span className="panel-input-label">
        {node.label}
        <strong>{formatValue(ratio, { style: "percent", digits: 0 })}</strong>
      </span>
      <progress value={ratio} max={1} />
    </label>
  );
}

export type PanelLeafNode = Exclude<PanelNode, { children: PanelNode[] }>;

export function PanelLeaf({ node, path }: { node: PanelLeafNode; path: string }) {
  const { select, selection } = useSelection();
  const {panel,values} = usePanel();
  switch (node.type) {
    case "divider":
      return <hr className="panel-divider" />;
    case "text": {
      const style = textStyleAttributes(node);
      const declaration = node.bind ? panel.state.find(d=>d.name===node.bind) : undefined;
      const bound = declaration ? values[declaration.name] : undefined;
      const text = node.text + (declaration ? (declaration.kind==="text" && typeof bound==="string" ? bound : describeInput(declaration,bound)) : "");
      const role = style["data-text-role"] ?? "body";
      const tone = style["data-ink-tone"];
      const indicator = tone === "warning" || tone === "positive" ? tone : undefined;
      const Element = role === "title" ? "h4" : role === "subtitle" ? "h5" : "p";
      return (
        <Element className="panel-text" {...style} data-text-role={role} data-tone={node.tone ?? "body"}>
          {indicator && <Icon name={indicator} size="small" />}
          <span>{tone === "warning" && <span className="sr-only">注意：</span>}{role === "metric" ? <ContentMeasure text={text} /> : text}</span>
        </Element>
      );
    }
    case "metric":
      return <MetricView node={node} />;
    case "image":
      return <PanelImage node={node} />;
    case "html":
      return <PanelHtml node={node} />;
    case "icon":
      return <ContentIcon {...node} />;
    case "tag":
      return (
        <span className="panel-tag" data-tone={node.tone ?? "neutral"}>
          {node.text}
        </span>
      );
    case "progress":
      return <ProgressView node={node} />;
    case "timeline":
      return (
        <ol className="panel-timeline">
          {node.items.map((item, index) => (
            <li key={index}>
              {node.select === "item" ? (
                <button
                  type="button"
                  className="panel-timeline-item"
                  aria-pressed={selection?.path === path && selection.itemIndex === index}
                  onClick={() =>
                    select({
                      path,
                      itemIndex: index,
                      label: `${item.time ? item.time + " · " : ""}${item.label}`,
                    })
                  }
                >
                  {item.time && <span className="panel-timeline-time">{item.time}</span>}
                  <span>{item.label}</span>
                  {item.detail && <span className="panel-timeline-detail">{item.detail}</span>}
                </button>
              ) : (
                <div className="panel-timeline-item">
                  {item.time && <span className="panel-timeline-time">{item.time}</span>}
                  <span>{item.label}</span>
                  {item.detail && <span className="panel-timeline-detail">{item.detail}</span>}
                </div>
              )}
            </li>
          ))}
        </ol>
      );
    case "diagram":
      return <Suspense fallback={null}>{node.kind === "flow" ? <FlowDiagram node={node} /> : <DiagramView node={node} />}</Suspense>;
    case "disclosure":
      return <Disclosures items={node.items} />;
    case "matrix":
      return <MatrixView node={node} />;
    case "table": {
      const rows=filterRows(node,values,panel.state);
      return (
        <div className="panel-table">
        {path && node.title && <h4 className="panel-table-title">{node.title}</h4>}
        <SortableTable
          label={node.title ?? "面板表格"}
          columns={node.columns}
          rows={rows}
          onSelect={
            node.select === "row"
              ? (row) =>
                  select({
                    path,
                    label: row.join(" · ").slice(0, 160),
                  })
              : undefined
          }
        />
        {!rows.length&&<p className="panel-filter-empty" role="status">没有符合当前条件的数据</p>}
        </div>
      );}
    case "chart": {
      const chart=filterChart(node,values,panel.state);
      return chart ? <Suspense fallback={<p className="panel-note">正在加载图表…</p>}><PanelChartNode node={chart} path={path} /></Suspense>
        : <div className="panel-filter-empty" role="status">{node.title && <strong>{node.title}：</strong>}没有符合当前条件的数据</div>;
    }
    case "input": case "multi": case "date": case "range":
      return <div className="panel-control-frame" data-control-size={node.size} data-control-tone={node.tone} data-control-orientation={node.orientation}><ExtendedControl node={node}/></div>;
    case "button": return <div className="panel-control-frame" data-control-size={node.size} data-control-tone={node.tone}><ControlButton node={node}/></div>;
    case "slider":
    case "number":
    case "select":
    case "toggle":
      return <div className="panel-control-frame" data-control-size={node.size} data-control-tone={node.tone} data-control-orientation={node.orientation}><BoundInput node={node} /></div>;
    default:
      return null;
  }
}
