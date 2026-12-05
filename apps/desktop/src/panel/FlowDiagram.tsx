import { useContext, useEffect, useMemo, useState } from "react";
import {
  BaseEdge, EdgeLabelRenderer, Handle, MarkerType, Position, ReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps,
} from "@xyflow/react";
import { Icon } from "../design-system/icons/Icon";
import "@xyflow/react/dist/style.css";
import "./flow.css";
import type { DiagramNode } from "./DiagramNode";
import { DiagramProgress, FigureActions, FigureChromeTitleContext, FigureTitleContext } from "./figureActions";
import { edgeId, layoutFlow, staging, type FlowRoute, type Geometry } from "./flowLayout";

type PointNode = Node<{ label: string; detail?: string; shape: string; horizontal: boolean }, "flow-card">;
type Link = Edge<{ route: FlowRoute; returning: boolean }, "flow-link">;

function Step({id, data}: NodeProps<PointNode>) {
  const isDecision = data.shape === "decision";
  return <div className="flow-node" data-kind={data.shape} data-diagram-node={id}>
    <Handle className="flow-hidden-handle" type="target" position={data.horizontal ? Position.Left : Position.Top} isConnectable={false} />
    {isDecision && <Icon name="help" size="small" />}
    <span title={[data.label, data.detail].filter(Boolean).join(" · ")}>{data.label}</span>
    <Handle className="flow-hidden-handle" type="source" position={data.horizontal ? Position.Right : Position.Bottom} isConnectable={false} />
  </div>;
}
function Connection({ id, markerEnd, label, data }: EdgeProps<Link>) {
  if (!data) return null;
  return <g data-diagram-edge={id} className={data.returning ? "flow-link flow-link-return" : "flow-link"}>
    <BaseEdge id={id} path={data.route.path} markerEnd={markerEnd} interactionWidth={0} />
    {label && data.route.label && <EdgeLabelRenderer>
      <span className="flow-branch" style={{left: data.route.label.x, top: data.route.label.y}}>{label}</span>
    </EdgeLabelRenderer>}
  </g>;
}
const nodeTypes = {"flow-card": Step};
const edgeTypes = {"flow-link": Connection};
const a11y = {
  "node.a11yDescription.default": "只读流程节点。按 Tab 前往下一个节点。",
  "edge.a11yDescription.default": "流程连线。",
};
const viewport = {x: 0, y: 0, zoom: 1};
const branding = {hideAttribution: true};

export default function FlowDiagram({node}: {node: DiagramNode}) {
  const active = useContext(DiagramProgress);
  const outer = useContext(FigureTitleContext);
  const chrome = useContext(FigureChromeTitleContext);
  const label = node.title ?? outer ?? "流程图";
  const [open, setOpen] = useState(false);
  const key = JSON.stringify(node);
  const [done, setDone] = useState<{key: string; data: Geometry} | null>(null);
  const preset = useMemo(() => staging(node), [node]);
  useEffect(() => {
    if (active || node.nodes.length < 2) return;
    let current = true;
    void layoutFlow(key, node).then(data => {
      if (current) setDone({key, data});
    }).catch(() => {
      // worker 禁用或布局失败时仍有可读节点、连线和文字结构。
      if (current) setDone({key, data: preset});
    });
    return () => { current = false; };
  }, [active, key, node, preset]);
  // 当前回合已逐步显示的内容保留到最终几何准备完成。
  const geometry = !active && done?.key === key ? done.data : preset;
  const horizontal = node.direction === "right";
  const lookup = new Map(node.nodes.map(item => [item.id, item]));
  const groups = new Map(node.groups?.map(group => [group.id, group.label]));
  const nodes: PointNode[] = node.nodes.flatMap(item => {
    const box = geometry.boxes.get(item.id);
    return box ? [{id: item.id, type: "flow-card", width: box.width, height: box.height,
      position: {x: box.x, y: box.y}, data: {label: item.label, detail: item.detail, shape: item.shape ?? "process", horizontal},
      ariaLabel: item.label, draggable: false, selectable: false, connectable: false}] : [];
  });
  const edges: Link[] = node.edges.flatMap(edge => {
    const id = edgeId(edge);
    const route = geometry.routes.get(id);
    const source = geometry.boxes.get(edge.from), target = geometry.boxes.get(edge.to);
    if (!route || !source || !target) return [];
    const returning = horizontal ? target.x < source.x : target.y < source.y;
    return [{id, type: "flow-link", source: edge.from, target: edge.to, label: edge.label,
      markerEnd: {type: MarkerType.ArrowClosed, width: 13, height: 13, color: "var(--flow-wire)"},
      selectable: false, focusable: false, data: {route, returning}}];
  });
  return <figure className="panel-diagram flow-figure" aria-label={label}>
    <figcaption className="figure-heading">
      <h3 className={label === chrome ? "sr-only" : undefined}>{label}</h3>
      <FigureActions label="图形选项" disclosure="查看文字结构" open={open} toggle={() => setOpen(value => !value)} />
    </figcaption>
    <div className="diagram-viewport flow-viewport" tabIndex={0}
      aria-label={`${label}图形；图较大时可滚动查看`} data-flow-layout={geometry.engine} data-flow-stream={active ? "true" : undefined}>
      <div className="flow-canvas" style={{width: geometry.width, height: geometry.height}}>
        {nodes.length > 0 && <ReactFlow<PointNode, Link>
          nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          defaultViewport={viewport} minZoom={1} maxZoom={1}
          nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
          panOnDrag={false} panOnScroll={false} zoomOnScroll={false} zoomOnPinch={false}
          zoomOnDoubleClick={false} selectionOnDrag={false} preventScrolling={false}
          autoPanOnNodeFocus={false} edgesFocusable={false}
          ariaLabelConfig={a11y} proOptions={branding} />}
      </div>
    </div>
    <div className="diagram-transcript" hidden={!open}>
      <ul>{node.nodes.map(item => <li key={item.id}>{[item.label, groups.get(item.group ?? ""), item.detail].filter(Boolean).join(" · ")}</li>)}</ul>
      {node.edges.length > 0 && <ol>{node.edges.map(edge =>
        <li key={edgeId(edge)}>{lookup.get(edge.from)?.label} → {lookup.get(edge.to)?.label}{edge.label ? `（${edge.label}）` : ""}</li>
      )}</ol>}
    </div>
  </figure>;
}
