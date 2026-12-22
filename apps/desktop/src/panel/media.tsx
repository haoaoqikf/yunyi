import { createContext, useContext } from "react";
import type { PanelNode, ReplyComponent, ResourceReference } from "../client";
import { findResource, resourceKey } from "../resource";
import { ResourceImage, type OpenResource } from "../Resources";

export const PanelMediaContext = createContext<{resources: ResourceReference[]; onOpen: OpenResource} | null>(null);

export function panelImageKeys(parts: ReplyComponent[], resources: ResourceReference[]) {
  const keys = new Set<string>();
  const walk = (node: PanelNode) => {
    if (node.type === "image") {
      const resource = findResource(resources,node.resource);
      if (resource?.kind === "image") keys.add(resourceKey(resource));
    }
    if ("children" in node) node.children.forEach(walk);
  };
  parts.forEach(part => walk(part.layout));
  return [...keys];
}

export function PanelImage({node}: {node: Extract<PanelNode,{type:"image"}>}) {
  // Never ask the resource API for a model-supplied URL or a reference outside
  // this answer's authorized resource list.
  const context = useContext(PanelMediaContext);
  const resource = findResource(context?.resources,node.resource);
  return <figure className="panel-content-image" data-image-size={node.size ?? "full"}
    data-image-aspect={node.aspect ?? "auto"} data-image-fit={node.fit ?? "contain"}>
    <div className="panel-image-frame">
      {context && resource?.kind === "image"
        ? <ResourceImage resource={resource} alt={node.alt} onOpen={context.onOpen} />
        : <p className="panel-image-unavailable" role="status">{node.alt}（图片暂不可用）</p>}
    </div>
    {node.caption && <figcaption>{node.caption}</figcaption>}
  </figure>;
}
