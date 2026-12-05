import { createContext, lazy, Suspense, useContext, useMemo } from "react";
import { Renderer, createLibrary, createParser, defineComponent } from "@openuidev/react-lang";
import { z } from "zod";
import { SortableTable } from "../Table";

const PanelCard = lazy(() => import("../Panel").then((mod) => ({ default: mod.PanelCard })));
const Origin = createContext<number | undefined>(undefined);
const Streaming = createContext(false);
const label = z.string().min(1).max(120);
const trendProps = z.object({
  title: label,
  unit: z.string().max(24),
  categories: z.array(label).min(1).max(80),
  series: z.array(z.object({
    label,
    values: z.array(z.number().nullable()).min(1).max(80),
  })).min(1).max(4),
});

function SeriesChart({ props, kind }: { props: z.infer<typeof trendProps>; kind: "line" | "bar" }) {
  const messageId = useContext(Origin);
  const { data, success } = trendProps.safeParse(props);
  if (!success || data.series.some((entry) => entry.values.length !== data.categories.length))
    return <p role="status">图表数据未完整生成。</p>;
  return (
    <Suspense fallback={<p role="status">正在加载图形…</p>}>
      <PanelCard messageId={messageId} part={{ type: "panel", title: data.title, state: [], computed: [],
        layout: { type: "chart", kind, title: data.title,
          x: { label: "类别" }, y: { label: "数值", unit: data.unit },
          categories: data.categories, series: data.series },
      }} />
    </Suspense>
  );
}
const TrendChart = defineComponent({
  name: "TrendChart",
  description: "在原对话画现有云仪折线。缺值使用 null；每组数值与横轴一一对应。",
  props: trendProps,
  component: ({ props }) => <SeriesChart kind="line" props={props} />,
});
const BarChart = defineComponent({
  name: "BarChart",
  description: "使用原生柱状图比较给定类别。每组数值与横轴一一对应。",
  props: trendProps.extend({}),
  component: ({ props }) => <SeriesChart kind="bar" props={props} />,
});

const tableProps = z.object({
  title: label,
  columns: z.array(label).min(1).max(8),
  rows: z.array(z.array(z.string().max(300)).max(8)).min(1).max(60),
});
const DataTable = defineComponent({
  name: "DataTable",
  description: "按标题、列名和数据行展示原生可排序表格，行与列必须等宽。",
  props: tableProps,
  component: ({ props }) => {
    const { data, success } = tableProps.safeParse(props);
    if (!success || data.rows.some((row) => row.length !== data.columns.length))
      return <p role="status">表格数据未完整生成。</p>;
    return <SortableTable label={data.title} columns={data.columns} rows={data.rows} />;
  },
});
const nodeId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/);
const flowLabel = z.string().trim().min(1).max(80);
const flowNodeProps = z.object({
  id: nodeId, label: flowLabel, rank: z.number().int().min(0).max(23), lane: z.number().int().min(0).max(4),
  shape: z.enum(["process", "decision", "terminal"]).optional(),
});
const flowEdgeProps = z.object({ from: nodeId, to: nodeId, label: flowLabel.optional() });
const FlowNode = defineComponent({
  name: "FlowNode", description: "带固定层、列坐标的流程节点；只能作为 FlowChart 的数据。",
  props: flowNodeProps, component: () => null,
});
const FlowEdge = defineComponent({
  name: "FlowEdge", description: "连接两个流程节点 id；只能作为 FlowChart 的数据。",
  props: flowEdgeProps, component: () => null,
});
const flowProps = z.object({
  title: flowLabel, lanes: z.number().int().min(1).max(5),
  items: z.array(z.union([FlowNode.ref, FlowEdge.ref])).max(60),
});
// OpenUI 的 ref 用于描述模型的源语法；渲染器传入的已解析引用含 typeName 和 props。
const resolvedFlowProps = flowProps.extend({
  items: z.array(z.object({
    type: z.literal("element"), typeName: z.enum(["FlowNode", "FlowEdge"]), props: z.unknown(),
  })).max(60),
});
const invalidFlow = <p role="status">流程图未能完整显示，请重试。</p>;
const FlowChart = defineComponent({
  name: "FlowChart",
  description: "按声明顺序显示完整节点；边只有在两端节点可用时才可显示。",
  props: flowProps,
  component: ({ props }) => {
    const messageId = useContext(Origin);
    const streaming = useContext(Streaming);
    const { data, success } = resolvedFlowProps.safeParse(props);
    if (!success) return streaming ? null : invalidFlow;
    const ids = new Set<string>(), slots = new Set<string>(), links = new Set<string>();
    const nodes: z.infer<typeof flowNodeProps>[] = [];
    const edges: z.infer<typeof flowEdgeProps>[] = [];
    let incomplete = false;
    for (const item of data.items) {
      if (item.typeName === "FlowNode") {
        const parsed = flowNodeProps.safeParse(item.props);
        if (!parsed.success) { incomplete = true; continue; }
        const node = parsed.data;
        const slot = `${node.rank}/${node.lane}`;
        if (ids.has(node.id) || slots.has(slot) || node.lane >= data.lanes || nodes.length >= 24) {
          incomplete = true; continue;
        }
        ids.add(node.id);
        slots.add(slot);
        nodes.push(node);
      }
    }
    for (const item of data.items) {
      if (item.typeName !== "FlowEdge") continue;
      const parsed = flowEdgeProps.safeParse(item.props);
      if (!parsed.success) { incomplete = true; continue; }
      const edge = parsed.data;
      const key = `${edge.from}/${edge.to}`;
      if (!ids.has(edge.from) || !ids.has(edge.to) || links.has(key) || edges.length >= 36) {
        incomplete = true; continue;
      }
      links.add(key);
      edges.push(edge);
    }
    if (!streaming && (incomplete || nodes.length < 2 || !edges.length)) return invalidFlow;
    return <Suspense fallback={<p role="status">正在加载图形…</p>}>
      <PanelCard messageId={messageId} part={{ type: "panel", title: data.title, state: [], computed: [],
        layout: { type: "diagram", kind: "flow", title: data.title, nodes, edges, flowLanes: data.lanes },
      }} />
    </Suspense>;
  },
});
const layoutProps = z.object({ children: z.array(z.union([TrendChart.ref, BarChart.ref, DataTable.ref, FlowChart.ref])).max(3) });
const Visual = defineComponent({
  name: "Visual", description: "依次展示已经登记的只读图形节点。",
  props: layoutProps,
  component: ({ props, renderNode }) => <div className="openui-visual">{renderNode(props.children)}</div>,
});

const catalog = createLibrary({ root: "Visual", components: [Visual, TrendChart, BarChart, DataTable, FlowChart, FlowNode, FlowEdge] });
// 目录只接受常量与组件组合，不提供宿主调用、URL 副作用、工具、查询和表单提交。
const allowed = (source: string) => {
  if (source.length > 24_000 || source.split("\n").length > 74) return false;
  const lexical = source.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  if (/[@$]|\]\]>openui:|\b(?:Query|Mutation)\s*\(/.test(lexical)) return false;
  let depth = 0;
  for (const symbol of lexical) {
    if ("([{".includes(symbol) && ++depth > 32) return false;
    if (")]}".includes(symbol) && --depth < 0) return false;
  }
  return true;
};

const parser = createParser(catalog.toJSONSchema(), catalog.root);
const unrenderable = <p role="status">这段图形未能显示。</p>;

export function OpenUIVisualBlock({ source, streaming, messageId }: {
  source: string; streaming: boolean; messageId?: number;
}) {
  const flow = /(?:^|\n)\s*\w+\s*=\s*FlowChart\s*\(/.test(source);
  // SDK 会给半句话自动补括号。只让完整的行推进流程图，不显示未写完的节点或分支标签。
  const input = flow && streaming ? source.slice(0, source.lastIndexOf("\n") + 1) : source;
  const show = useMemo(() => {
    if (source.length > 24_000 || !allowed(input)) return false;
    if (streaming) return true;
    try {
      const { root, meta } = parser.parse(input);
      return root?.typeName === "Visual" && Array.isArray(root.props.children) && root.props.children.length > 0
        && (!flow || (!meta.incomplete && !meta.unresolved.length && !meta.errors.length));
    } catch { return false; }
  }, [source, input, flow, streaming]);
  if (!show) return flow ? invalidFlow : unrenderable;
  return <Origin.Provider value={messageId}>
    <Streaming.Provider value={streaming}>
      <Renderer.Root response={input} library={catalog} isStreaming={streaming} toolProvider={null}>
        <Renderer.Content data-yunyi-openui="" />
      </Renderer.Root>
    </Streaming.Provider>
  </Origin.Provider>;
}
