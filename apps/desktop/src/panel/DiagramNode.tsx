import { useContext, useId, useMemo, useState } from "react";
import { FigureActions, FigureTitleContext, FigureChromeTitleContext } from "./figureActions";
import { EntityDiagram, GanttDiagram } from "./EngineeringDiagrams";

export type DiagramAttribute = { name: string; data_type?: string; key?: "primary" | "foreign" | "unique" };
export type DiagramItem = {
  id: string; label: string; detail?: string; shape?: "process" | "decision" | "terminal" | "initial" | "final"; group?: string;
  rank?: number; lane?: number;
  start?: string; end?: string; progress?: number; attributes?: DiagramAttribute[];
};
type Cardinality = "1" | "0..1" | "0..*" | "1..*";
type DiagramEdge = { from: string; to: string; label?: string; from_cardinality?: Cardinality; to_cardinality?: Cardinality };
type DiagramGroup = { id: string; label: string };

export type DiagramNode = {
  type: "diagram";
  title?: string;
  kind: "flow" | "architecture" | "state" | "sequence" | "gantt" | "er";
  direction?: "down" | "right";
  nodes: DiagramItem[];
  edges: DiagramEdge[];
  groups?: DiagramGroup[];
  flowLanes?: number;
};

type Position = { x: number; y: number; primary: number; cross: number; rank: number };
const boxWidth = 148, boxHeight = 60;

// Kahn 分层前，先以输入顺序 DFS 标记回边。回边不参与分层，仍作为真实连线绘制。
function flowRanks(node: DiagramNode) {
  const outgoing = new Map(node.nodes.map((item) => [item.id, [] as DiagramEdge[]]));
  for (const edge of node.edges) outgoing.get(edge.from)?.push(edge);
  const visiting = new Set<string>(), done = new Set<string>(), back = new Set<DiagramEdge>();
  function visit(id: string) {
    if (done.has(id)) return;
    visiting.add(id);
    for (const edge of outgoing.get(id) ?? []) {
      if (visiting.has(edge.to)) back.add(edge);
      else visit(edge.to);
    }
    visiting.delete(id);
    done.add(id);
  }
  for (const item of node.nodes) visit(item.id);

  const ranks = new Map(node.nodes.map((item) => [item.id, 0]));
  const indegree = new Map(ranks);
  for (const edge of node.edges) if (!back.has(edge)) indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  const queue = node.nodes.filter((item) => indegree.get(item.id) === 0).map((item) => item.id);
  for (const id of queue) {
    for (const edge of outgoing.get(id) ?? []) {
      if (back.has(edge)) continue;
      ranks.set(edge.to, Math.max(ranks.get(edge.to) ?? 0, (ranks.get(id) ?? 0) + 1));
      const left = (indegree.get(edge.to) ?? 1) - 1;
      indegree.set(edge.to, left);
      if (!left) queue.push(edge.to);
    }
  }
  return ranks;
}

function layoutDiagram(node: DiagramNode) {
  const groups = new Map((node.groups ?? []).map((group, index) => [group.id, index]));
  const layered = node.kind === "architecture" && groups.size > 0;
  const fixed = node.kind === "flow" && node.flowLanes != null;
  const ranks = fixed ? new Map(node.nodes.map(({id, rank}) => [id, rank ?? 0])) : layered
    ? new Map(node.nodes.map((item) => [item.id, groups.get(item.group ?? "") ?? groups.size]))
    : flowRanks(node);
  const rows: DiagramItem[][] = [];
  for (const item of node.nodes) (rows[ranks.get(item.id) ?? 0] ??= []).push(item);
  const horizontal = node.direction === "right";
  const primaryStep = horizontal ? 225 : 124;
  const crossStep = horizontal ? 89 : 177;
  const primaryHalf = (horizontal ? boxWidth : boxHeight) / 2;
  const crossHalf = (horizontal ? boxHeight : boxWidth) / 2;
  const start = 50 + primaryHalf;
  const crossStart = 34 + crossHalf;
  const maxRow = fixed ? node.flowLanes! : Math.max(1, ...rows.filter(Boolean).map((items) => items.length));
  const forwardEnd = crossStart * 2 + crossStep * (maxRow - 1);
  const returnCount = node.edges.filter((edge) => (ranks.get(edge.to) ?? 0) <= (ranks.get(edge.from) ?? 0)).length;
  const primarySize = start * 2 + primaryStep * Math.max(0, rows.length - 1);
  const crossSize = forwardEnd + (fixed || returnCount ? (horizontal ? 58 : 72) : 0);
  const width = horizontal ? primarySize : crossSize;
  const height = horizontal ? crossSize : primarySize;
  const xy = (primary: number, cross: number) => horizontal ? [primary, cross] as const : [cross, primary] as const;
  const position = new Map<string, Position>();
  const itemsById = new Map(node.nodes.map((item) => [item.id, item]));
  rows.forEach((items, rank) => {
    items.forEach((item, index) => {
      const primary = start + rank * primaryStep;
      const cross = crossStart + crossStep * (fixed ? item.lane ?? 0 : index + (maxRow - items.length) / 2);
      const [x, y] = xy(primary, cross);
      position.set(item.id, { x, y, primary, cross, rank });
    });
  });

  const port = (siblings: DiagramEdge[], edge: DiagramEdge) => {
    const i = siblings.indexOf(edge);
    return Math.max(-24, Math.min(24, (i - (siblings.length - 1) / 2) * 8));
  };
  let returns = 0;
  const edges = node.edges.map((edge) => {
    const from = position.get(edge.from)!, to = position.get(edge.to)!;
    const origin = itemsById.get(edge.from);
    const target = itemsById.get(edge.to);
    const radius = (item: DiagramItem | undefined) => item?.shape === "initial" || item?.shape === "final" ? 10 : primaryHalf;
    const back = to.rank <= from.rank;
    let path: string, label: readonly [number, number];
    if (back) {
      const lane = forwardEnd - 16 + (returns++ % 5) * 10;
      // 从层间空隙绕到图外沿，不穿过同一层的节点；自环同样从另一端进入。
      const originP = from.primary + radius(origin);
      const targetP = to.primary - radius(target);
      const coords = [
        xy(originP, from.cross), xy(originP + 21, from.cross), xy(originP + 21, lane),
        xy(targetP - 21, lane), xy(targetP - 21, to.cross), xy(targetP, to.cross),
      ];
      path = coords.map((point, i) => (i ? "L" : "M") + point.join(" ")).join(" ");
      label = xy((originP + targetP) / 2, lane);
    } else {
      const point = (item: DiagramItem | undefined) => item?.shape === "decision" || radius(item) !== primaryHalf;
      const acrossFrom = from.cross + (point(origin) ? 0 : port(node.edges.filter((link) => link.from === edge.from), edge));
      const acrossTo = to.cross + (point(target) ? 0 : port(node.edges.filter((link) => link.to === edge.to), edge));
      const startP = from.primary + radius(origin);
      const endP = to.primary - radius(target);
      const leave = startP + 14;
      const arrive = endP - 14;
      const mid = startP + Math.min(30, (endP - startP) / 2);
      // 连接跨层边时沿泳道侧边走，避免穿过中间节点。
      const lane = (to.rank - from.rank > 1) ? forwardEnd - 13 : undefined;
      const coords = lane === undefined
        ? [xy(startP, acrossFrom), xy(mid, acrossFrom), xy(mid, acrossTo), xy(endP, acrossTo)]
        : [xy(startP, acrossFrom), xy(leave, acrossFrom), xy(leave, lane),
          xy(arrive, lane), xy(arrive, acrossTo), xy(endP, acrossTo)];
      path = coords.map((point, i) => (i ? "L" : "M") + point.join(" ")).join(" ");
      label = lane === undefined ? xy(mid - 2, (acrossFrom + acrossTo) / 2) : xy((leave + arrive) / 2, lane);
    }
    return { path, label, back, edge };
  });
  const layers = !layered ? [] : rows.flatMap((items, rank) => {
    if (!items.length) return [];
    const group = node.groups?.[rank]?.label ?? "未分组";
    const primary = start + rank * primaryStep - primaryHalf - (horizontal ? 20 : 24);
    // 架构层使用柔和的大块背景，箭头仍独立、有方向。
    return [{ rank, label: group, x: horizontal ? primary : 10, y: horizontal ? 6 : primary,
      width: horizontal ? boxWidth + 40 : forwardEnd - 20,
      height: horizontal ? forwardEnd - 12 : boxHeight + 34 }];
  });
  return { width, height, position, edges, layers };
}

function lines(text: string, maxUnits: number) {
  const result: string[] = [];
  let used = 0, line = "";
  for (const character of text.trim()) {
    const count = /[\u0000-\u007f]/.test(character) ? 1 : 2;
    if (used + count > maxUnits) {
      result.push(line.trim());
      if (result.length === 2) {
        result[1] += "…";
        return result;
      }
      line = "";
      used = 0;
    }
    line += character;
    used += count;
  }
  if (line) result.push(line.trim());
  return result;
}

export function DiagramView({ node }: { node: DiagramNode }) {
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const arrow = useId();
  const shape = useMemo(() => ["sequence", "gantt", "er"].includes(node.kind) ? null : layoutDiagram(node), [node]);
  const outerTitle = useContext(FigureTitleContext);
  const chromeTitle = useContext(FigureChromeTitleContext);
  const label = node.title ?? outerTitle ?? ({
    flow: "流程图", architecture: "分层架构图", state: "状态转换图",
    sequence: "交互时序图", gantt: "项目进度甘特图", er: "实体关系图",
  }[node.kind]);
  if (node.kind === "gantt") return <GanttDiagram node={node} label={label} arrow={arrow} />;
  if (node.kind === "er") return <EntityDiagram node={node} label={label} />;
  if (!shape) return <SequenceDiagram node={node} label={label} arrow={arrow} />;
  const lookup = new Map(node.nodes.map((item) => [item.id, item]));
  const groupLabel = new Map((node.groups ?? []).map((group) => [group.id, group.label]));
  return (
    <figure className="panel-diagram" aria-label={label}>
      <figcaption className="figure-heading">
        <h3 className={label === chromeTitle ? "sr-only" : undefined}>{label}</h3>
        <FigureActions label="图形选项" disclosure="查看文字结构" open={transcriptOpen}
          toggle={() => setTranscriptOpen((open) => !open)} />
      </figcaption>
      <div className="diagram-viewport" tabIndex={0} aria-label={`${label}图形；图较大时可滚动查看`}>
        <svg role="img" aria-label={label} viewBox={`0 0 ${shape.width} ${shape.height}`}
          style={{ width: `${shape.width}px`, minWidth: `${Math.min(460, shape.width)}px`, maxWidth: shape.width > 900 ? "none" : "100%" }}>
          <defs>
            <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse"
              markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--muted)" />
            </marker>
          </defs>
          {shape.layers.map((layer) => (
            <g key={layer.rank}>
              <rect x={layer.x} y={layer.y} width={layer.width} height={layer.height}
                rx="12" fill="var(--fill)" stroke="var(--line)" />
              <text x={layer.x + 12} y={layer.y + 16} fontSize="11" fill="var(--muted)">
                {lines(layer.label, Math.min(40, Math.floor((layer.width - 24) / 6)))[0]}
              </text>
            </g>
          ))}
          {shape.edges.map(({ edge, path, back }) => (
            <path key={`${edge.from}/${edge.to}`} data-diagram-edge d={path} fill="none" stroke="var(--muted)"
              strokeWidth="1.4" strokeLinejoin="round" strokeDasharray={back ? "5 3" : undefined}
              markerEnd={`url(#${arrow})`} />
          ))}
          {node.nodes.map((item) => {
            const at = shape.position.get(item.id)!;
            const caption = node.kind === "flow" && item.group ? groupLabel.get(item.group) : undefined;
            const summary = lines(item.label, item.shape === "decision" ? 14 : 18);
            const x = at.x - boxWidth / 2, y = at.y - boxHeight / 2;
            const terminalState = item.shape === "initial" || item.shape === "final";
            return (
              <g data-diagram-node={item.id} key={item.id}>
                <title>{[item.label, caption, item.detail].filter(Boolean).join(" · ")}</title>
                {terminalState ? (<>
                  {item.shape === "final" && <circle cx={at.x} cy={at.y} r="10" stroke="var(--data-primary)" fill="none" />}
                  <circle cx={at.x} cy={at.y} r={item.shape === "final" ? 6 : 10} fill="var(--data-primary)" />
                </>) : item.shape === "decision" ? (
                  <path d={`M ${at.x} ${y} L ${x + boxWidth} ${at.y} L ${at.x} ${y + boxHeight} L ${x} ${at.y} Z`}
                    fill="var(--surface)" stroke="var(--data-primary)" />
                ) : (
                  <rect x={x} y={y} width={boxWidth} height={boxHeight} rx={item.shape === "terminal" || node.kind === "state" ? 24 : 10}
                    fill="var(--surface)" stroke={item.shape === "terminal" ? "var(--data-primary)" : "var(--line)"} />
                )}
                <text x={at.x + (terminalState ? 15 : 0)} y={at.y + (summary.length > 1 ? -4 : 5) - (caption ? 6 : 0)}
                  textAnchor={terminalState ? "start" : "middle"} fill="var(--ink)" fontSize="12">
                  {summary.map((part, index) => <tspan key={index} x={at.x + (terminalState ? 15 : 0)} dy={index ? 15 : 0}>{part}</tspan>)}
                </text>
                {caption && <text x={at.x} y={at.y + 19} textAnchor="middle" fill="var(--muted)" fontSize="9">
                  {lines(caption, 18)[0]}
                </text>}
              </g>
            );
          })}
          {shape.edges.map(({ edge, label: at }) => edge.label && (
            <text key={`${edge.from}/${edge.to}`} x={at[0]} y={at[1] - 5} fontSize="11" textAnchor="middle"
              paintOrder="stroke" stroke="var(--surface)" strokeWidth="5" fill="var(--ink)">
              {edge.label.length > 16 ? edge.label.slice(0, 15) + "…" : edge.label}
            </text>
          ))}
        </svg>
      </div>
      <div className="diagram-transcript" hidden={!transcriptOpen}>
        <ul>
          {node.nodes.map((item) => <li key={item.id}>{[
            item.label, item.group ? groupLabel.get(item.group) : "", item.detail,
          ].filter(Boolean).join(" · ")}</li>)}
        </ul>
        {node.edges.length > 0 && <ol>
          {node.edges.map((edge) => <li key={`${edge.from}/${edge.to}`}>
            {lookup.get(edge.from)?.label} → {lookup.get(edge.to)?.label}
            {edge.label ? `（${edge.label}）` : ""}
          </li>)}
        </ol>}
      </div>
    </figure>
  );
}

function SequenceDiagram({ node, label, arrow }: { node: DiagramNode; label: string; arrow: string }) {
  const step = 154, start = 76, eventTop = 88, eventStep = 56;
  const columns = new Map(node.nodes.map((item, index) => [item.id, start + step * index]));
  const names = new Map(node.nodes.map((item) => [item.id, item.label]));
  const width = step * node.nodes.length + 22;
  const height = eventTop + eventStep * node.edges.length + 12;
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const chromeTitle = useContext(FigureChromeTitleContext);
  return (
    <figure className="panel-diagram" aria-label={label}>
      <figcaption className="figure-heading">
        <h3 className={label === chromeTitle ? "sr-only" : undefined}>{label}</h3>
        <FigureActions label="图形选项" disclosure="查看文字结构" open={transcriptOpen}
          toggle={() => setTranscriptOpen((open) => !open)} />
      </figcaption>
      <div className="diagram-viewport" tabIndex={0} aria-label={`${label}图形；图较大时可滚动查看`}>
        <svg role="img" aria-label={label} viewBox={`0 0 ${width} ${height}`}
          style={{ width: `${width}px`, minWidth: `${Math.min(460, width)}px`, maxWidth: width > 900 ? "none" : "100%" }}>
          <defs>
            <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse"
              markerWidth="8" markerHeight="8" orient="auto">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--muted)" />
            </marker>
          </defs>
          {node.nodes.map((item) => {
            const x = columns.get(item.id)!;
            return <g key={item.id} data-diagram-node={item.id}>
              <title>{[item.label, item.detail].filter(Boolean).join(" · ")}</title>
              <line x1={x} y1="54" x2={x} y2={height - 8} stroke="var(--line)" strokeDasharray="5 4" />
              <rect x={x - 64} y="12" width="128" height="42" rx="10" fill="var(--surface)" stroke="var(--line)" />
              <text x={x} y="30" textAnchor="middle" fontSize="12" fill="var(--ink)">
                {lines(item.label, 17).map((part, i) => <tspan key={i} x={x} dy={i ? 14 : 0}>{part}</tspan>)}
              </text>
            </g>;
          })}
          {node.edges.map((edge, index) => {
            const x1 = columns.get(edge.from)!, x2 = columns.get(edge.to)!;
            const y = eventTop + index * eventStep;
            const self = x1 === x2;
            return <g key={index}>
              <title>{`${names.get(edge.from)}→${names.get(edge.to)}${edge.label ? "：" + edge.label : ""}`}</title>
              <path data-diagram-edge d={self ? `M${x1},${y} h46 v18 h-46` : `M${x1},${y} L${x2},${y}`}
                fill="none" stroke="var(--muted)" strokeWidth="1.4" markerEnd={`url(#${arrow})`} />
              {edge.label && <text x={(x1 + x2) / 2 + (self ? 23 : 0)} y={y - 6} textAnchor="middle"
                paintOrder="stroke" stroke="var(--surface)" strokeWidth="5" fill="var(--ink)" fontSize="11">
                {lines(edge.label, 22)[0]}
              </text>}
            </g>;
          })}
        </svg>
      </div>
      <div className="diagram-transcript" hidden={!transcriptOpen}>
        <ol>{node.edges.map((edge, index) => <li key={index}>{names.get(edge.from)} → {names.get(edge.to)}
          {edge.label ? `（${edge.label}）` : ""}</li>)}</ol>
      </div>
    </figure>
  );
}
