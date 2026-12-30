import type { PanelNode } from "../contracts/panel";
import { createContext, useContext, useMemo, type CSSProperties } from "react";
import { Renderer, createLibrary, defineComponent } from "@openuidev/react-lang";
import { z } from "zod";
import { PanelLeaf, type PanelLeafNode } from "../panel/nodes";
import { panelMeasure } from "../contentMeasure";
import { reportPlotSpace } from "./figureAnchors";
import { mainGrid, pageGrid, fullRow, type Measure } from "../pageLayout";

const Leaves = createContext<ReadonlyMap<string, PanelLeafNode> | null>(null);
const Measures = createContext<ReadonlyMap<string, Measure[]> | null>(null);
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
    path: z.string(),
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
    const measures=useContext(Measures)?.get(props.path)??[];
    if (props.kind === "group")
      return <section className="panel-group" aria-label={props.label} data-panel-surface={props.surface || undefined}>
        <h4>{props.label}</h4>{content}
      </section>;
    const className = props.kind === "vstack" ? "panel-stack" : "panel-" + props.kind;
    const share = props.kind === "row" && props.share >= 5 && props.share <= 8 ? props.share : undefined;
    const measured = props.kind === "row" && !props.iconEdge && !props.actionRow && measures.length>0;
    // Keep compact controls, badges and icon/text rows on their existing layout.
    // Meaningful content collections use the same row fitting as the whole page.
    const adaptive = (props.kind==="row" || props.kind==="grid") && !props.iconEdge && !props.actionRow
      && measures.length>1 && measures.some(m=>m.height>140 || m.heightAt || m===fullRow);
    const split = measured && measures.length===2 && (share!==undefined || adaptive);
    const suggestedShare = share ?? Math.max(4,Math.min(8,Math.round(12*measures[0]?.ideal/(measures[0]?.ideal+measures[1]?.ideal))||6));
    const gridMin = Math.max(0,...measures.filter(m=>Number.isFinite(m.min)).map(m=>m.min));
    const style = props.kind === "grid" ? {"--panel-columns":props.columns,...(gridMin?{"--panel-cell-min":`${gridMin}px`}:{})}
      : share === undefined ? undefined : {"--panel-first":share + "fr","--panel-second":12-share + "fr"};
    return <div className={className} data-panel-measured={measured||undefined}
      data-panel-auto-split={split&&share===undefined||undefined}
      data-panel-adaptive-grid={adaptive&&!split||undefined}
      ref={split?mainGrid(measures,suggestedShare,false,"--panel-first","--panel-second"):
        adaptive?pageGrid(measures,"*",props.kind==="grid"?props.columns:12):
        measured&&share===undefined?(el:HTMLDivElement|null)=>{
          if(!el)return;
          Array.from(el.children).forEach((child,i)=>{
            const m=measures[i];if(!m||!(child instanceof HTMLElement))return;
            child.style.setProperty("--panel-min",Number.isFinite(m.min)?`${m.min}px`:"100%");
            child.style.setProperty("--panel-grow",String(Number.isFinite(m.ideal)?Math.max(1,Math.round(m.ideal/320)):1));
          });
        }:undefined}
      data-panel-share={share} data-icon-edge={props.iconEdge || undefined} data-panel-action-row={props.actionRow || undefined} style={style as CSSProperties | undefined}>
      {content}
    </div>;
  },
});

const library = createLibrary({ id: "yunyi-panel-layout", components: [Leaf, Layout] });

function layoutProgram(root: PanelNode) {
  const leaves = new Map<string, PanelLeafNode>();
  const measures = new Map<string, Measure[]>();
  function encode(node: PanelNode, path: string): string {
    if ("children" in node) {
      measures.set(path,node.children.map(child=>panelMeasure(child,reportPlotSpace(child),reportPlotSpace)));
      const children = node.children.map((child, index) => encode(child, path ? path + "." + index : String(index)));
      const title = node.type === "group" ? node.title : "";
      const columns = node.type === "grid" ? node.columns ?? 2 : 2;
      const share = node.type === "row" ? node.share ?? 0 : 0;
      const surface = node.type === "group" ? node.surface ?? "" : "";
      const iconEdge = node.type === "row" && !node.share && node.children.length === 2
        ? node.children[0].type === "icon" && node.children[1].type === "text" ? "start"
          : node.children[1].type === "icon" && node.children[0].type === "text" ? "end" : "" : "";
      const actionRow = node.type==="row" && node.children.every(child=>child.type==="button");
      return `Layout(${JSON.stringify(node.type)}, ${JSON.stringify(path)}, ${JSON.stringify(title)}, ${columns}, ${share}, ${JSON.stringify(surface)}, ${JSON.stringify(iconEdge)}, ${actionRow}, [${children.join(", ")}])`;
    }
    leaves.set(path, node);
    return `Leaf(${JSON.stringify(path)})`;
  }
  const response = "root = " + encode(root, "");
  return { response, leaves, measures };
}

/** 只替换已验证节点的布局渲染；状态、图表、业务动作保留现有边界。 */
export function PanelLayout({ root }: { root: PanelNode }) {
  const { response, leaves, measures } = useMemo(() => layoutProgram(root), [root]);
  return <Leaves.Provider value={leaves}><Measures.Provider value={measures}>
    <Renderer.Root library={library} response={response} toolProvider={null}>
      <Renderer.Content className="panel-openui-layout" data-yunyi-openui="" />
    </Renderer.Root>
  </Measures.Provider></Leaves.Provider>;
}
