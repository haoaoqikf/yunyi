import { createContext, lazy, Suspense, useContext, useMemo } from "react";
import { Renderer, createLibrary, createParser, defineComponent } from "@openuidev/react-lang";
import { z } from "zod";
import { SortableTable } from "../Table";

const PanelCard = lazy(() => import("../Panel").then((mod) => ({ default: mod.PanelCard })));
const Origin = createContext<number | undefined>(undefined);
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
const flowNodeProps = z.object({ id: nodeId, label, shape: z.unknown().optional() });
const flowProps = z.object({
  title: label,
  nodes: z.array(flowNodeProps).min(1).max(24),
  edges: z.array(z.object({ from: nodeId, to: nodeId, label: label.optional() })).max(36),
});
const checkedFlowProps = flowProps.extend({
  // OpenUI 会省略非法的可选枚举值。先保留原值，再决定是否展示整张图。
  nodes: z.array(flowNodeProps.extend({
    shape: z.enum(["process", "decision", "terminal"]).optional(),
  })).min(1).max(24),
});
const FlowChart = defineComponent({
  name: "FlowChart",
  description: "使用云仪原有的流程图。节点 id 唯一，边只能引用已声明的节点。",
  props: flowProps,
  component: ({ props }) => {
    const messageId = useContext(Origin);
    const { data, success } = checkedFlowProps.safeParse(props);
    const unavailable = <p role="status">流程图数据未完整生成。</p>;
    if (!success) return unavailable;
    const ids = new Set(data.nodes.map(({ id }) => id));
    const edges = new Set(data.edges.map(({ from, to }) => `${from}:${to}`));
    if (ids.size !== data.nodes.length || edges.size !== data.edges.length
      || data.edges.some(({ from, to }) => !ids.has(from) || !ids.has(to))) return unavailable;
    return <Suspense fallback={<p role="status">正在加载图形…</p>}>
      <PanelCard messageId={messageId} part={{ type: "panel", title: data.title, state: [], computed: [],
        layout: { type: "diagram", kind: "flow", title: data.title, nodes: data.nodes, edges: data.edges },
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

const catalog = createLibrary({ root: "Visual", components: [Visual, TrendChart, BarChart, DataTable, FlowChart] });
// 目录只接受常量与组件组合，不提供宿主调用、URL 副作用、工具、查询和表单提交。
const allowed = (source: string) => {
  if (source.length > 24_000 || source.split("\n").length > 50) return false;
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
  const show = useMemo(() => {
    if (!allowed(source)) return false;
    if (streaming) return true;
    try {
      const root = parser.parse(source).root;
      return root?.typeName === "Visual" && Array.isArray(root.props.children) && root.props.children.length > 0;
    } catch { return false; }
  }, [source, streaming]);
  if (!show) return unrenderable;
  return <Origin.Provider value={messageId}>
    <Renderer.Root response={source} library={catalog} isStreaming={streaming} toolProvider={null}>
      <Renderer.Content data-yunyi-openui="" />
    </Renderer.Root>
  </Origin.Provider>;
}
