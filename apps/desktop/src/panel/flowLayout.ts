import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import type { DiagramEdge, DiagramItem, DiagramNode } from "./DiagramNode";

export type XY = { x: number; y: number };
export type Box = XY & { width: number; height: number };
export type FlowRoute = { path: string; label?: XY; source: XY; target: XY };
export type Geometry = { width: number; height: number; boxes: Map<string, Box>; routes: Map<string, FlowRoute>; engine: "staged" | "elk" };
export const edgeId = ({ from, to }: DiagramEdge) => from + "/" + to;

// The same model-order depth-first walk supplies feedback edges for ranking
// and drawing; layout coordinates alone cannot identify a cyclic dependency.
export function logicalReturns(node: DiagramNode): ReadonlySet<DiagramEdge> {
  const outgoing = new Map(node.nodes.map(item => [item.id, [] as DiagramEdge[]]));
  for (const edge of node.edges) outgoing.get(edge.from)?.push(edge);
  const active = new Set<string>(), seen = new Set<string>(), returns = new Set<DiagramEdge>();
  function visit(id: string) {
    if (seen.has(id)) return;
    active.add(id);
    for (const edge of outgoing.get(id) ?? []) {
      if (active.has(edge.to)) returns.add(edge);
      else visit(edge.to);
    }
    active.delete(id);
    seen.add(id);
  }
  for (const item of node.nodes) visit(item.id);
  return returns;
}

const PAD = 24;
const LABEL_PX = 14;
const LINE = 21;
const WIDTH_MAX = 232;
let canvas: CanvasRenderingContext2D | null | undefined;
function width(text: string, weight = 500): number {
  if (canvas === undefined) canvas = typeof CanvasRenderingContext2D === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!canvas) return Array.from(text).reduce((sum, character) => sum + (/^[\x00-\x7f]$/.test(character) ? 8 : LABEL_PX), 0);
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font-ui").trim() || "sans-serif";
  canvas.font = `${weight} ${LABEL_PX}px ${family}`;
  return canvas.measureText(text).width;
}
export function isCompactDecision(shape: string, label: string) {
  return shape === "decision" && !label.includes("\n") && width(label, 610) <= 124;
}
function size(item: DiagramItem) {
  if (isCompactDecision(item.shape ?? "", item.label)) return {
    width: Math.min(WIDTH_MAX, Math.max(182, Math.ceil(width(item.label, 610) * 1.64 + 20))),
    height: 76,
  };
  const emphasis = item.shape === "decision" || item.shape === "terminal" ? 610 : 500;
  const available = WIDTH_MAX - 34;
  let used = 0, lines = 1;
  const tokens = item.label.match(/[A-Za-z0-9_.:-]+|\r?\n|[^\r\n]/gu) ?? [];
  for (const token of tokens) {
    const measured = width(token, emphasis);
    if (token.includes("\n")) { ++lines; used = 0; continue; }
    if (measured > available) {
      if (used) { ++lines; used = 0; }
      const wraps = Math.max(0, Math.ceil(measured / available) - 1);
      lines += wraps;
      used = measured - wraps * available;
    } else if (used + measured > available) {
      ++lines; used = measured;
    } else used += measured;
  }
  const min = item.shape === "terminal" ? 116 : item.shape === "decision" ? 176 : 144;
  return {
    width: Math.min(WIDTH_MAX, Math.max(min, Math.ceil(width(item.label, emphasis) + 38))),
    height: Math.max(48, lines * LINE + 28 + (item.shape === "decision" ? 6 : 0)),
  };
}
const has = (boxes: Map<string, Box>, { from, to }: DiagramEdge) => boxes.has(from) && boxes.has(to);
const fmt = ({ x, y }: XY) => `${x} ${y}`;

export function staging(node: DiagramNode): Geometry {
  const boxes = new Map<string, Box>();
  const sideways = node.direction === "right";
  // 指定泳道的流式只按已校验的槽位放入；后来的节点和连线不影响已有槽位。
  const layerStep = sideways ? 273 : 155;
  const parallelStep = sideways ? 155 : 263;
  let farX = sideways ? 0 : (node.flowLanes ?? 1) * parallelStep;
  let farY = sideways ? (node.flowLanes ?? 1) * parallelStep : 0;
  node.nodes.forEach((item, i) => {
    const rank = Math.max(0, item.rank ?? i);
    const lane = Math.max(0, item.lane ?? 0);
    const dims = size(item);
    const x = PAD + (sideways ? rank * layerStep : lane * parallelStep + (WIDTH_MAX - dims.width) / 2);
    const y = PAD + (sideways ? lane * parallelStep : rank * layerStep);
    farX = Math.max(farX, x + dims.width);
    farY = Math.max(farY, y + dims.height);
    boxes.set(item.id, { x, y, ...dims });
  });
  const routes = new Map<string, FlowRoute>();
  for (const edge of node.edges.filter(e => has(boxes, e))) {
    const a = boxes.get(edge.from)!, b = boxes.get(edge.to)!;
    const source = sideways ? { x: a.x + a.width, y: a.y + a.height / 2 } : { x: a.x + a.width / 2, y: a.y + a.height };
    const target = sideways ? { x: b.x, y: b.y + b.height / 2 } : { x: b.x + b.width / 2, y: b.y };
    const mx = (source.x + target.x) / 2, my = (source.y + target.y) / 2;
    const bends = sideways ? [{ x: mx, y: source.y }, { x: mx, y: target.y }] : [{ x: source.x, y: my }, { x: target.x, y: my }];
    routes.set(edgeId(edge), { path: [source, ...bends, target].map((p, index) => (index ? "L " : "M ") + fmt(p)).join(" "),
      source, target, label: { x: mx + (sideways ? 0 : 16), y: my - 9 } });
  }
  return { width: Math.max(270, farX + PAD), height: Math.max(104, farY + PAD), boxes, routes, engine: "staged" };
}

/** ELK uses rectangular bounds. Extend an offset port to the visible decision
 * outline so a multi-edge diamond never appears disconnected. */
function decisionAnchor(item: DiagramItem | undefined, box: Box | undefined, port: XY): XY {
  if (!item || !box || !isCompactDecision(item.shape ?? "", item.label)) return port;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const rx = box.width / 2, ry = box.height / 2;
  const nx = Math.abs(port.x - cx) / rx;
  const ny = Math.abs(port.y - cy) / ry;
  if (ny >= nx) {
    return {x:port.x, y:cy + Math.sign(port.y - cy) * ry * Math.max(0, 1 - nx) * .98};
  }
  return {x:cx + Math.sign(port.x - cx) * rx * Math.max(0, 1 - ny) * .98, y:port.y};
}

let elkPromise: Promise<import("elkjs/lib/elk-api").ELK> | undefined;
const recent = new Map<string, Promise<Geometry>>();
async function arranged(node: DiagramNode): Promise<Geometry> {
  const output = staging(node);
  const rank = new Map(node.nodes.map(item => [item.id, item.rank]));
  const graph: ElkNode = {
    id: "chart", layoutOptions: {
      "elk.algorithm": "layered", "elk.direction": node.direction === "right" ? "RIGHT" : "DOWN",
      "elk.edgeRouting": "ORTHOGONAL", "elk.padding": "[top=24,left=24,bottom=24,right=24]",
      "elk.spacing.nodeNode": "34", "elk.spacing.edgeNode": "22",
      "elk.layered.spacing.nodeNodeBetweenLayers": "24", "elk.layered.spacing.edgeNodeBetweenLayers": "15",
      "elk.layered.nodePlacement.favorStraightEdges": "true",
      "elk.layered.cycleBreaking.strategy": "GREEDY_MODEL_ORDER",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.edgeLabels.placement": "CENTER",
    },
    children: node.nodes.map(({id}) => {
      const box = output.boxes.get(id)!;
      return { id, width: box.width, height: box.height };
    }),
    edges: node.edges.filter(edge => has(output.boxes, edge)).map((edge): ElkExtendedEdge => ({
      id: edgeId(edge), sources: [edge.from], targets: [edge.to],
      // 语义主路径优先保留方向，复核/回退仍由布局引擎走独立线路。
      layoutOptions: {"elk.layered.priority.direction": (rank.get(edge.from) ?? 0) < (rank.get(edge.to) ?? 0) ? "100" : "0"},
      labels: edge.label ? [{ text: edge.label, width: Math.ceil(width(edge.label) + 20), height: 23 }] : [],
    })),
  };
  elkPromise ??= Promise.all([import("elkjs/lib/elk-api"), import("elkjs/lib/elk-worker.min.js?worker")])
    .then(([{default: Elk}, {default: WorkerSource}]) => new Elk({workerFactory: () => new WorkerSource()}));
  const engine = await elkPromise;
  const done = await engine.layout(graph);
  const boxes = new Map((done.children ?? []).map(child => [child.id, {
    x: child.x ?? 0, y: child.y ?? 0, width: child.width!, height: child.height!,
  }]));
  const routes = new Map<string, FlowRoute>();
  const byId = new Map(node.nodes.map(item => [item.id, item]));
  for (const edge of done.edges ?? []) {
    const segments = edge.sections ?? [];
    const start = segments[0], end = segments.at(-1);
    if (!start || !end) continue;
    const label = edge.labels?.[0];
    const from = edge.sources[0]!, to = edge.targets[0]!;
    const source = decisionAnchor(byId.get(from), boxes.get(from), start.startPoint);
    const target = decisionAnchor(byId.get(to), boxes.get(to), end.endPoint);
    routes.set(edge.id!, {
      path: segments.map((section, index) => [
        ...(index === 0 && source !== start.startPoint ? [source] : []),
        section.startPoint, ...(section.bendPoints ?? []), section.endPoint,
        ...(index === segments.length - 1 && target !== end.endPoint ? [target] : []),
      ].map((point, i) => (i ? "L " : "M ") + fmt(point)).join(" ")).join(" "),
      source, target,
      label: label && { x: (label.x ?? 0) + label.width! / 2, y: (label.y ?? 0) + label.height! / 2 },
    });
  }
  return { width: Math.ceil(done.width ?? output.width), height: Math.ceil(done.height ?? output.height), boxes, routes, engine: "elk" };
}
export function layoutFlow(key: string, node: DiagramNode) {
  const prior = recent.get(key);
  if (prior) return prior;
  if (recent.size >= 24) recent.delete(recent.keys().next().value!);
  const pending = arranged(node).catch((error: unknown) => {
    recent.delete(key);
    elkPromise = undefined;
    throw error;
  });
  recent.set(key, pending);
  return pending;
}
