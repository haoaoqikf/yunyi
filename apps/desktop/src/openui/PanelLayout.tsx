import { createContext, useContext, useMemo, type CSSProperties } from "react";
import { Renderer, createLibrary, defineComponent } from "@openuidev/react-lang";
import { z } from "zod";
import type { PanelNode } from "../client";
import { PanelLeaf, type PanelLeafNode } from "../panel/nodes";

const Leaves = createContext<ReadonlyMap<string, PanelLeafNode> | null>(null);
const Leaf = defineComponent({
  name: "Leaf",
  description: "引用已由核心校验的图表、图解、表格、指标或输入。",
  props: z.object({ path: z.string() }),
  component: ({ props: { path } }) => {
    const leaf = useContext(Leaves)?.get(path);
    return leaf ? <PanelLeaf node={leaf} path={path} /> : null;
  },
});

const Layout = defineComponent({
  name: "Layout",
  description: "组织纵向、横向、网格或带标题的分组。",
  props: z.object({
    kind: z.enum(["vstack", "row", "grid", "group"]),
    label: z.string(),
    columns: z.number(),
    children: z.array(z.unknown()),
  }),
  component: ({ props, renderNode }) => {
    const content = renderNode(props.children);
    if (props.kind === "group")
      return <section className="panel-group" aria-label={props.label}><h4>{props.label}</h4>{content}</section>;
    const className = props.kind === "vstack" ? "panel-stack" : "panel-" + props.kind;
    return <div className={className}
      style={props.kind === "grid" ? { "--panel-columns": props.columns } as CSSProperties : undefined}>
      {content}
    </div>;
  },
});

const library = createLibrary({ id: "yunyi-panel-layout", components: [Leaf, Layout] });

function layoutProgram(root: PanelNode) {
  const leaves = new Map<string, PanelLeafNode>();
  function encode(node: PanelNode, path: string): string {
    if ("children" in node) {
      const children = node.children.map((child, index) => encode(child, path ? path + "." + index : String(index)));
      const title = node.type === "group" ? node.title : "";
      const columns = node.type === "grid" ? node.columns ?? 2 : 2;
      return `Layout(${JSON.stringify(node.type)}, ${JSON.stringify(title)}, ${columns}, [${children.join(", ")}])`;
    }
    leaves.set(path, node);
    return `Leaf(${JSON.stringify(path)})`;
  }
  const response = "root = " + encode(root, "");
  return { response, leaves };
}

/** 只替换已验证节点的布局渲染；状态、图表、业务动作保留现有边界。 */
export function PanelLayout({ root }: { root: PanelNode }) {
  const { response, leaves } = useMemo(() => layoutProgram(root), [root]);
  return <Leaves.Provider value={leaves}>
    <Renderer.Root library={library} response={response} toolProvider={null}>
      <Renderer.Content className="panel-openui-layout" data-yunyi-openui="" />
    </Renderer.Root>
  </Leaves.Provider>;
}
