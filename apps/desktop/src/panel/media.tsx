import type { PanelNode, ReplyComponent } from "../contracts/panel";
import type { ResourceReference } from "../contracts/resource";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { findResource, resourceKey } from "../resource";
import { ActiveResourcePreview, ResourceImage, VisualReply, type OpenResource } from "../Resources";
import { Button } from "../design-system/components/Button";

export const PanelMediaContext = createContext<{resources: ResourceReference[]; onOpen: OpenResource; pending?: boolean} | null>(null);

function panelResourceKeys(parts: ReplyComponent[], resources: ResourceReference[], type: "image" | "html") {
  const keys = new Set<string>();
  const walk = (node: PanelNode) => {
    if (node.type === type) {
      const resource = findResource(resources,node.resource);
      if (resource?.kind === (type === "image" ? "image" : "web")) keys.add(resourceKey(resource));
    }
    if ("children" in node) node.children.forEach(walk);
  };
  parts.forEach(part => walk(part.layout));
  return [...keys];
}

export const panelImageKeys = (parts: ReplyComponent[], resources: ResourceReference[]) => panelResourceKeys(parts,resources,"image");
export const panelHtmlKeys = (parts: ReplyComponent[], resources: ResourceReference[]) => panelResourceKeys(parts,resources,"html");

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

const stopEvent = "yunyi-escape-start";
export function PanelHtml({node}: {node: Extract<PanelNode,{type:"html"}>}) {
  const context = useContext(PanelMediaContext);
  const resource = findResource(context?.resources,node.resource);
  const activePreview = useContext(ActiveResourcePreview);
  const uid = useId();
  const root = useRef<HTMLElement>(null);
  const [running,setRunning] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const available = Boolean(resource?.kind === "web" && context);
  const expanded = Boolean(resource && activePreview === resourceKey(resource));
  // A single explicitly launched inline program may run. Closing or leaving
  // the page unmounts its iframe (and its audio and WebGL context), not merely
  // a cooperative pause request sent to model-generated code.
  useEffect(() => {
    const stopOthers = (event: Event) => { if ((event as CustomEvent<string>).detail !== uid) setRunning(false); };
    const hidden = () => { if (document.hidden) setRunning(false); };
    const observer = typeof IntersectionObserver === "undefined" ? undefined :
      new IntersectionObserver(([entry])=>{ if (!entry?.isIntersecting) setRunning(false); }, { rootMargin:"100px" });
    if (root.current) observer?.observe(root.current);
    window.addEventListener(stopEvent,stopOthers);
    document.addEventListener("visibilitychange",hidden);
    return () => { observer?.disconnect(); window.removeEventListener(stopEvent,stopOthers); document.removeEventListener("visibilitychange",hidden); };
  }, [uid]);
  useEffect(() => { if (!available || expanded || context?.pending) setRunning(false); }, [available, expanded, context?.pending, node.resource]);
  function start() {
    window.dispatchEvent(new CustomEvent(stopEvent,{detail:uid}));
    setAttempt(value=>value+1);
    setRunning(true);
  }
  const canRun = available && !context?.pending && !expanded;
  return <section ref={root} className="panel-html" data-html-mode={node.mode ?? "interactive"} data-html-size={node.size ?? "full"}
    data-html-aspect={node.aspect ?? "auto"} aria-label={node.title}>
    <header className="panel-html-head"><h4>{node.title}</h4>
      {running && canRun ? <Button variant="quiet" type="button" onClick={()=>setRunning(false)}>停止演示</Button> : null}
      {available && !context?.pending && <Button variant="quiet" type="button" onClick={()=>{
        setRunning(false); window.dispatchEvent(new CustomEvent(stopEvent,{detail:"preview"})); context!.onOpen({...resource!,escape_html:true});
      }} aria-label={`展开演示：${node.title}`} data-preview-trigger={resourceKey(resource!)}>{expanded?"已展开":"展开演示"}</Button>}
    </header>
    {node.summary && <p className="panel-text">{node.summary}</p>}
    {running && canRun && resource?.kind === "web" ? <VisualReply key={attempt} resource={{...resource,escape_html:true}}
      onOpen={ref=>{setRunning(false);context!.onOpen({...ref,escape_html:true});}} hideExpand /> :
      <div className="panel-html-placeholder">
        {canRun ? <Button variant="primary" type="button" onClick={start}>运行演示</Button> :
          <p role="status">{context?.pending ? "正在准备演示…" : expanded ? "已展开演示" : "演示资源暂不可用"}</p>}
      </div>}
  </section>;
}
