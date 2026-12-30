import type { DiagramNode } from "../contracts/diagram";
import { useContext, useEffect, useId, useMemo, useState } from "react";
import { DiagramViewport } from "./DiagramViewport";
import {
  BaseEdge, EdgeLabelRenderer, Handle, MarkerType, Position, ReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps,
} from "@xyflow/react";
import { Icon } from "../design-system/icons/Icon";
import { keepWheelPassive } from "../design-system/charts/nativeWheel";
import "@xyflow/react/dist/style.css";
import "./flow.css";
import { DiagramProgress, FigureActions, FigureAnnotationContext, FigureInsight, FigureTitleContext } from "./figureActions";
import { edgeId, layoutFlow, logicalReturns, staging, type FlowRoute, type Geometry } from "./flowLayout";

type PointNode = Node<{
  label: string; detail?: string; annotation?: string; shape: string; horizontal: boolean;
  inspect?: () => void; active: boolean; detailsId: string; terminalIcon: "inbox" | "forward";
}, "flow-card">;
type Link = Edge<{ route: FlowRoute; returning: boolean }, "flow-link">;

function Step({id, data}: NodeProps<PointNode>) {
  const glyph = data.shape === "decision" ? "tasks"
    : data.shape === "initial" ? "inbox" : data.shape === "final" ? "forward"
    : data.shape === "terminal" ? data.terminalIcon : "file";
  const words = <>
    <span className="flow-node-icon" aria-hidden="true"><Icon name={glyph} size="small" /></span>
    <span className="flow-node-words">
      <span className="flow-node-label" title={[data.label, data.detail].filter(Boolean).join(" · ")}>{data.label}</span>
      {data.annotation && <span className="flow-node-annotation" data-message-copy-body>{data.annotation}</span>}
    </span>
  </>;
  return <div className="flow-node" data-kind={data.shape} data-diagram-node={id} data-inspected={data.active || undefined}>
    <Handle id="in" className="flow-hidden-handle" type="target" position={data.horizontal ? Position.Left : Position.Top} isConnectable={false} />
    {data.inspect ? <button type="button" className="flow-node-action nodrag nopan"
      onClick={data.inspect} aria-pressed={data.active} aria-controls={data.detailsId}>{words}</button> : words}
    <Handle id="out" className="flow-hidden-handle" type="source" position={data.horizontal ? Position.Right : Position.Bottom} isConnectable={false} />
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
  "node.a11yDescription.default": "按 Tab 选择流程步骤，按 Enter 查看后续影响。",
  "edge.a11yDescription.default": "流程连线。",
};
const viewport = {x: 0, y: 0, zoom: 1};
const branding = {hideAttribution: true};

function prepareFlowRenderer(flow: HTMLDivElement | null) {
  // The ref runs before React Flow binds D3 listeners in its effects.
  const renderer = flow?.querySelector<HTMLElement>(".react-flow__renderer");
  if (renderer) return keepWheelPassive(renderer);
}

export default function FlowDiagram({node}: {node: DiagramNode}) {
  const active = useContext(DiagramProgress);
  const annotation = useContext(FigureAnnotationContext);
  const outer = useContext(FigureTitleContext);
  const label = node.title ?? outer ?? "流程图";
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  const detailsId = useId();
  const layoutNode = useMemo(() => annotation && "node" in annotation
    ? {...node,nodes:node.nodes.map(item=>item.id===annotation.node ? {...item,displayAnnotation:annotation.text} : item)}
    : node, [node,annotation]);
  const key = useMemo(() => JSON.stringify(layoutNode), [layoutNode]);
  const [done, setDone] = useState<{key: string; data: Geometry} | null>(null);
  const preset = useMemo(() => staging(layoutNode), [layoutNode]);
  const feedbackEdges = useMemo(() => logicalReturns(node), [node]);
  useEffect(() => {
    if (active || node.nodes.length < 2) return;
    let current = true;
    void layoutFlow(key, layoutNode).then(data => {
      if (current) setDone({key, data});
    }).catch(() => {
      // worker 禁用或布局失败时仍有可读节点、连线和文字结构。
      if (current) setDone({key, data: preset});
    });
    return () => { current = false; };
  }, [active, key, layoutNode, node.nodes.length, preset]);
  // 当前回合已逐步显示的内容保留到最终几何准备完成。
  const geometry = !active && done?.key === key ? done.data : preset;
  const horizontal = node.direction === "right";
  const lookup = new Map(node.nodes.map(item => [item.id, item]));
  const groups = new Map(node.groups?.map(group => [group.id, group.label]));
  const selectedNode = active || !selected ? undefined : lookup.get(selected);
  const affected: typeof node.nodes = [];
  if (selectedNode) {
    const seen = new Set([selectedNode.id]);
    const visited = [selectedNode.id];
    for (let i = 0; i < visited.length; i++) {
      for (const edge of node.edges) {
        if (edge.from !== visited[i] || seen.has(edge.to)) continue;
        const next = lookup.get(edge.to);
        if (!next) continue;
        seen.add(edge.to);
        visited.push(edge.to);
        affected.push(next);
      }
    }
  }

  const first = node.nodes[0]?.id;
  const nodes: PointNode[] = node.nodes.flatMap(item => {
    const box = geometry.boxes.get(item.id);
    // ELK or the staged layout already knows the node bounds. Seed the
    // invisible ports so a newly mounted/previously skipped diagram need not
    // wait for React Flow's DOM measurements before exposing its real edges.
    return box ? [{id: item.id, type: "flow-card", width: box.width, height: box.height,
      handles: [
        {id:"in",type:"target",position:horizontal?Position.Left:Position.Top,
          x:horizontal?0:box.width/2,y:horizontal?box.height/2:0},
        {id:"out",type:"source",position:horizontal?Position.Right:Position.Bottom,
          x:horizontal?box.width:box.width/2,y:horizontal?box.height/2:box.height},
      ],
      position: {x: box.x, y: box.y}, data: {
        label: item.label, detail: item.detail, annotation: annotation && "node" in annotation && annotation.node === item.id ? annotation.text : undefined, shape: item.shape ?? "process", horizontal, detailsId,
        active: selectedNode?.id === item.id, terminalIcon:item.id === first ? "inbox" : "forward",
        inspect: active ? undefined : () => setSelected(current => current === item.id ? undefined : item.id),
      },
      draggable: false, selectable: false, connectable: false, focusable: false}] : [];
  });
  const edges: Link[] = node.edges.flatMap(edge => {
    const id = edgeId(edge);
    const route = geometry.routes.get(id);
    const source = geometry.boxes.get(edge.from), target = geometry.boxes.get(edge.to);
    if (!route || !source || !target) return [];
    const returning = feedbackEdges.has(edge) || (horizontal ? target.x < source.x : target.y < source.y);
    return [{id, type: "flow-link", source: edge.from, target: edge.to, sourceHandle:"out",targetHandle:"in", label: edge.label,
      markerEnd: {type: MarkerType.ArrowClosed, width: 13, height: 13, color: "var(--flow-wire)"},
      selectable: false, focusable: false, data: {route, returning}}];
  });
  return <figure className="panel-diagram flow-figure" data-diagram-kind="flow" aria-label={label}>
    <figcaption className="figure-heading">
      <h3>{label}</h3>
      <FigureActions label="图形选项" disclosure="查看文字结构" open={open} toggle={() => setOpen(value => !value)} />
    </figcaption>
      <FigureInsight />
    <DiagramViewport label={label} flow={{layout:geometry.engine, streaming:active}}>
      <div className="flow-canvas" style={{width: geometry.width, height: geometry.height}}>
        {nodes.length > 0 && <ReactFlow<PointNode, Link>
          ref={prepareFlowRenderer} id={detailsId+"-flow"}
          nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          defaultViewport={viewport} minZoom={1} maxZoom={1}
          nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
          panOnDrag={false} panOnScroll={false} zoomOnScroll={false} zoomOnPinch={false}
          zoomActivationKeyCode={null} panActivationKeyCode={null}
          zoomOnDoubleClick={false} selectionOnDrag={false} preventScrolling={false}
          autoPanOnNodeFocus={false} edgesFocusable={false}
          ariaLabelConfig={a11y} proOptions={branding} />}
      </div>
    </DiagramViewport>
    <section id={detailsId} className="flow-impact" aria-label="后续影响" hidden={!selectedNode} aria-live="polite">
      {selectedNode && <>
        <h4>{selectedNode.label} · 后续影响</h4>
        {selectedNode.detail && <p>{selectedNode.detail}</p>}
        {annotation && "node" in annotation && annotation.node === selectedNode.id && <p>{annotation.text}</p>}
        {affected.length ? <ul>{affected.map(item => <li key={item.id}>
          {item.label}{item.detail ? ` · ${item.detail}` : ""}
        </li>)}</ul> : <p>图中没有后续步骤。</p>}
      </>}
    </section>
    <div className="diagram-transcript" hidden={!open}>
      <ul>{node.nodes.map(item => <li key={item.id}>{[item.label, groups.get(item.group ?? ""), item.detail,
        annotation && "node" in annotation && annotation.node === item.id ? annotation.text : undefined
      ].filter(Boolean).join(" · ")}</li>)}</ul>
      {node.edges.length > 0 && <ol>{node.edges.map(edge =>
        <li key={edgeId(edge)}>{lookup.get(edge.from)?.label} → {lookup.get(edge.to)?.label}{edge.label ? `（${edge.label}）` : ""}</li>
      )}</ol>}
    </div>
  </figure>;
}
