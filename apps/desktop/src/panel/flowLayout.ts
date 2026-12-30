import type { DiagramEdge, DiagramItem, DiagramNode } from "../contracts/diagram";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";

export type XY = { x: number; y: number };
export type Box = XY & { width: number; height: number };
export type FlowRoute = { path: string; label?: XY; source: XY; target: XY };
export type Geometry = { width: number; height: number; boxes: Map<string, Box>; routes: Map<string, FlowRoute>; engine: "staged" | "lanes" | "elk" };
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
function size(item: DiagramItem) {
  const emphasis = item.shape === "decision" || item.shape === "terminal" ? 610 : 500;
  const available = WIDTH_MAX - 64;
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
  const min = 144;
  return {
    width: Math.min(WIDTH_MAX, Math.max(min, Math.ceil(width(item.label, emphasis) + 64))),
    height: Math.max(48, lines * LINE + 24) + (item.displayAnnotation ? 40 : 0),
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

/**
 * Preserve an authored straight lane when a simple branch steps out and back.
 * More general graphs still use ELK, including multiple detours or cross-lane edges.
 */
export function detourLayout(node: DiagramNode): Geometry | undefined {
  if (node.direction === "right" || node.flowLanes !== 2 || node.nodes.length > 8) return;
  if (node.nodes.some(n => n.rank === undefined || n.lane === undefined || n.lane < 0 || n.lane > 1)) return;
  const main = node.nodes.filter(n => n.lane === 0).sort((a,b) => a.rank! - b.rank!);
  const side = node.nodes.filter(n => n.lane === 1);
  if (main.length < 3 || side.length !== 1 || new Set(main.map(n=>n.rank)).size !== main.length) return;
  const [detour] = side;
  const junction = main.find(n => n.rank === detour!.rank && n.shape === "decision");
  if (!junction || junction === main[0] || junction === main.at(-1)) return;
  const out = node.edges.find(e => e.from === junction.id && e.to === detour!.id);
  const back = node.edges.find(e => e.from === detour!.id && e.to === junction.id);
  if (!out || !back || node.edges.length !== main.length + 1
      || !main.slice(1).every((n,i)=>node.edges.some(e=>e.from===main[i]!.id && e.to===n.id))) return;
  const boxes = new Map<string,Box>();
  const widths = node.nodes.map(size);
  const laneWidth = Math.max(...widths.map(m=>m.width));
  const dimensions = new Map(node.nodes.map((n,i)=>[n.id,widths[i]!]));
  const center = PAD + laneWidth / 2;
  let y = PAD;
  for (const n of main) {
    const {width,height} = dimensions.get(n.id)!;
    boxes.set(n.id,{x:center-width/2,y,width,height});
    y += height + 58;
  }
  const a = boxes.get(junction.id)!;
  const {width,height} = dimensions.get(detour!.id)!;
  const b = {x:PAD+laneWidth+88+(laneWidth-width)/2,y:a.y+a.height/2-height/2,width,height};
  boxes.set(detour!.id,b);
  const routes = new Map<string,FlowRoute>();
  for (const e of node.edges) {
    const from = boxes.get(e.from)!, to = boxes.get(e.to)!;
    let points:XY[], label:XY;
    if (e === out) {
      points = [{x:a.x+a.width,y:a.y+a.height/2},{x:b.x,y:b.y+b.height/2}];
      label = {x:(points[0]!.x+points[1]!.x)/2,y:points[0]!.y-13};
    } else if (e === back) {
      const right = {x:b.x+b.width/2,y:b.y};
      const left = {x:a.x+a.width*.80,y:a.y};
      const top = Math.min(a.y,b.y)-20;
      points = [right,{x:right.x,y:top},{x:left.x,y:top},left];
      label = {x:(right.x+left.x)/2,y:top-12};
    } else {
      points = [{x:center,y:from.y+from.height},{x:center,y:to.y}];
      label = {x:center+18,y:(points[0]!.y+points[1]!.y)/2};
    }
    routes.set(edgeId(e),{source:points[0]!,target:points.at(-1)!,label:e.label?label:undefined,
      path:points.map((point,i)=>(i?"L ":"M ")+fmt(point)).join(" ")});
  }
  return {boxes,routes,width:PAD*2+laneWidth*2+88,height:y-58+PAD,engine:"lanes"};
}

let elkPromise: Promise<import("elkjs/lib/elk-api").ELK> | undefined;
const recent = new Map<string, Promise<Geometry>>();
async function arranged(node: DiagramNode): Promise<Geometry> {
  const compact = detourLayout(node);
  if (compact) return compact;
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
  for (const edge of done.edges ?? []) {
    const segments = edge.sections ?? [];
    const start = segments[0], end = segments.at(-1);
    if (!start || !end) continue;
    const label = edge.labels?.[0];
    const source = start.startPoint, target = end.endPoint;
    routes.set(edge.id!, {
      path: segments.map(section => [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map((point, i) => (i ? "L " : "M ") + fmt(point)).join(" ")).join(" "),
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
