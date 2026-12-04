/** 面板节点视图：布局、信息、表格与输入；类型由核心登记表约束。 */

import { lazy, Suspense, useEffect, useState, type CSSProperties } from "react";
import type { PanelNode, PanelStateDecl } from "../client";
import { SortableTable } from "../Table";
import { formatValue } from "./format";
import { usePanel, usePanelValue } from "./runtime";
import { useSelection } from "./selection";

const PanelChartNode = lazy(() => import("./ChartNode").then((m) => ({ default: m.PanelChartNode })));
const DiagramView = lazy(() => import("./DiagramNode").then((m) => ({ default: m.DiagramView })));

function childPath(parent: string, index: number) {
  return parent === "" ? String(index) : `${parent}.${index}`;
}

function Layout({ node, path }: { node: PanelNode; path: string }) {
  const children = "children" in node ? node.children : [];
  return (
    <>
      {children.map((child, index) => (
        <PanelNodeView key={childPath(path, index)} node={child} path={childPath(path, index)} />
      ))}
    </>
  );
}

type BoundNode = Extract<
  PanelNode,
  { type: "slider" | "number" | "select" | "toggle" }
>;

function inRange(value: number, decl: PanelStateDecl) {
  if (decl.min !== undefined && value < decl.min) return false;
  if (decl.max !== undefined && value > decl.max) return false;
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
        <input
          type="number"
          value={draft}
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
    return (
      <label className="panel-input panel-toggle">
        <input
          type="checkbox"
          checked={value === true}
          onChange={(event) => set(decl.name, event.currentTarget.checked)}
        />
        <span>{decl.label}</span>
      </label>
    );
  }
  const number = typeof value === "number" ? value : 0;
  if (node.type === "select") {
    return (
      <label className="panel-input">
        <span className="panel-input-label">{decl.label}</span>
        <select
          value={String(number)}
          onChange={(event) => set(decl.name, Number(event.currentTarget.value))}
        >
          {(decl.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (node.type === "number") {
    return <NumberField decl={decl} value={number} change={(next) => set(decl.name, next)} />;
  }
  const minimum = decl.min ?? 0;
  const maximum = decl.max ?? 100;
  const filled = Math.min(100, Math.max(0, ((number - minimum) / (maximum - minimum || 1)) * 100));
  return (
    <label className="panel-input">
      <span className="panel-input-label">
        {decl.label}
        <strong>
          {formatValue(number, decl.format)}
          {decl.unit ? ` ${decl.unit}` : ""}
        </strong>
      </span>
      <input
        type="range"
        aria-label={decl.label}
        min={minimum}
        max={maximum}
        style={{ "--slider-fill": `${filled}%` } as CSSProperties}
        step={decl.step ?? 1}
        value={number}
        aria-valuetext={`${formatValue(number, decl.format)}${decl.unit ? " " + decl.unit : ""}`}
        onChange={(event) => set(decl.name, event.currentTarget.valueAsNumber)}
      />
    </label>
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

export function PanelNodeView({ node, path }: { node: PanelNode; path: string }) {
  const { select, selection } = useSelection();
  switch (node.type) {
    case "vstack":
      return (
        <div className="panel-stack">
          <Layout node={node} path={path} />
        </div>
      );
    case "row":
      return (
        <div className="panel-row">
          <Layout node={node} path={path} />
        </div>
      );
    case "grid":
      return (
        <div
          className="panel-grid"
          style={{ "--panel-columns": node.columns ?? 2 } as CSSProperties}
        >
          <Layout node={node} path={path} />
        </div>
      );
    case "divider":
      return <hr className="panel-divider" />;
    case "group":
      return (
        <section className="panel-group" aria-label={node.title}>
          <h4>{node.title}</h4>
          <Layout node={node} path={path} />
        </section>
      );
    case "text":
      return (
        <p className="panel-text" data-tone={node.tone ?? "body"}>
          {node.text}
        </p>
      );
    case "metric":
      return <MetricView node={node} />;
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
                  aria-pressed={selection?.path === path}
                  onClick={() =>
                    select({
                      path,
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
      return <Suspense fallback={null}><DiagramView node={node} /></Suspense>;
    case "disclosure":
      return (
        <ol className="steps">
          {node.items.map((item, index) => (
            <li key={index}>
              <details>
                <summary><span>{String(index + 1).padStart(2, "0")}</span>{item.label}</summary>
                <p>{item.detail}</p>
              </details>
            </li>
          ))}
        </ol>
      );
    case "table":
      return (
        <div className="panel-table">
        <SortableTable
          label={node.title ?? "面板表格"}
          columns={node.columns}
          rows={node.rows}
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
        </div>
      );
    case "chart":
      return <Suspense fallback={<p className="panel-note">正在加载图表…</p>}><PanelChartNode node={node} path={path} /></Suspense>;
    case "slider":
    case "number":
    case "select":
    case "toggle":
      return <BoundInput node={node} />;
    default:
      return null;
  }
}
