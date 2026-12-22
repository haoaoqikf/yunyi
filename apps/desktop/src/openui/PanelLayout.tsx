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
    share: z.number(),
    surface: z.enum(["", "open", "light", "card"]),
    iconEdge: z.enum(["", "start", "end"]),
    actionRow: z.boolean(),
    children: z.array(z.unknown()),
  }),
  component: ({ props, renderNode }) => {
    const content = renderNode(props.children);
    if (props.kind === "group")
      return <section className="panel-group" aria-label={props.label} data-panel-surface={props.surface || undefined}>
        <h4>{props.label}</h4>{content}
      </section>;
    const className = props.kind === "vstack" ? "panel-stack" : "panel-" + props.kind;
    const share = props.kind === "row" && props.share >= 5 && props.share <= 8 ? props.share : undefined;
    const style = props.kind === "grid" ? {"--panel-columns":props.columns}
      : share === undefined ? undefined : {"--panel-first":share + "fr","--panel-second":12-share + "fr"};
    return <div className={className} data-panel-share={share} data-icon-edge={props.iconEdge || undefined} data-panel-action-row={props.actionRow || undefined} style={style as CSSProperties | undefined}>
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
      const share = node.type === "row" ? node.share ?? 0 : 0;
      const surface = node.type === "group" ? node.surface ?? "" : "";
      const iconEdge = node.type === "row" && !node.share && node.children.length === 2
        ? node.children[0].type === "icon" && node.children[1].type === "text" ? "start"
          : node.children[1].type === "icon" && node.children[0].type === "text" ? "end" : "" : "";
      const actionRow = node.type==="row" && node.children.every(child=>child.type==="button");
      return `Layout(${JSON.stringify(node.type)}, ${JSON.stringify(title)}, ${columns}, ${share}, ${JSON.stringify(surface)}, ${JSON.stringify(iconEdge)}, ${actionRow}, [${children.join(", ")}])`;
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
