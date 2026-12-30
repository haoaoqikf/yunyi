import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { boundedShare } from "../contentNavigation";
import { Button } from "../design-system/components/Button";
import { projectWorkspace } from "../intentPresentation";
import type { useWorkspaceSurfaces } from "./useWorkspaceSurfaces";

type LayoutInput = Omit<Parameters<typeof projectWorkspace>[0], "width" | "height" | "pane">;

export function useWorkspaceLayout(input: LayoutInput) {
  const [sceneWidth,setSceneWidth] = useState(1400);
  const [sceneHeight,setSceneHeight] = useState(800);
  const [visiblePane,setVisiblePane] = useState<"content"|"preview">("preview");
  const sceneGrid = useRef<HTMLDivElement>(null);
  const sceneDivider = useRef<HTMLDivElement>(null);
  const scenePanes = useRef<HTMLElement>(null);
  const resizingFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = sceneGrid.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const focused = document.activeElement;
      resizingFocus.current = focused instanceof HTMLElement &&
        (focused === sceneDivider.current || scenePanes.current?.contains(focused)) ? focused : null;
      setSceneWidth(Math.round(entry.contentRect.width));
      setSceneHeight(Math.round(entry.contentRect.height));
    });
    observer.observe(el);
    return () => observer.disconnect();
  },[]);
  const scene = projectWorkspace({ ...input, width: sceneWidth, height: sceneHeight, pane: visiblePane });
  const { compactPair } = scene;
  useLayoutEffect(() => {
    const previous = resizingFocus.current;
    resizingFocus.current = null;
    // The compact selector and the wide divider replace one another on resize.
    // Only recover focus lost with that control, never interrupt other input.
    if (!previous || previous.isConnected || document.activeElement !== document.body) return;
    const replacement = compactPair
      ? scenePanes.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      : sceneDivider.current;
    replacement?.focus({ preventScroll: true });
  }, [sceneWidth, sceneHeight, compactPair]);
  return { scene, sceneGrid, sceneDivider, scenePanes, sceneWidth, sceneHeight, visiblePane, setVisiblePane };
}

export function WorkspaceGrid({ layout, contentHost, children }: {
  layout: ReturnType<typeof useWorkspaceLayout>;
  contentHost: ReturnType<typeof useWorkspaceSurfaces>;
  children: ReactNode;
}) {
  const { scene, sceneGrid, sceneDivider, scenePanes, sceneWidth, sceneHeight, visiblePane, setVisiblePane } = layout;
  const { joined, compactPair, previewVisible } = scene;
  const { invalidatePresentation } = contentHost;
  const place = contentHost.layout.placement;
  const [dragShare,setDragShare] = useState<number>();
  const drag = useRef<{id:number;share:number} | undefined>(undefined);
  const stack = place === "stack";
  const baseMinimum = stack ? 200 : 380;
  const previewMinimum = stack ? 250 : 360;
  const span = Math.max(1, stack ? sceneHeight : sceneWidth);
  const minPreviewPercent = Math.max(34, 100 * previewMinimum / span);
  const maxPreviewPercent = Math.min(66, 100 * (span - baseMinimum) / span);
  const visibleShare = (share: number) => Math.min(maxPreviewPercent, Math.max(minPreviewPercent, share));
  const shownShare = visibleShare(dragShare ?? contentHost.layout.share);
  const reportedPercent = (share: number) => Math.round(share * 10) / 10;
  return <>
    {compactPair && <nav ref={scenePanes} className="scene-panes" aria-label="切换工作区内容">
      <Button variant="quiet" aria-pressed={visiblePane === "content"} onClick={() => setVisiblePane("content")}>工作内容</Button>
      <Button variant="quiet" aria-pressed={visiblePane === "preview"} onClick={() => setVisiblePane("preview")}>预览内容</Button>
    </nav>}
    <div ref={sceneGrid} className="scene-grid" data-placement={joined && !compactPair ? place : undefined}
      data-preview={previewVisible || undefined}
      style={{"--preview-share":(dragShare ?? contentHost.layout.share) + "%",
        "--split-base-min":baseMinimum + "px", "--split-preview-min":previewMinimum + "px"} as import("react").CSSProperties}>
      {joined && !compactPair && <div ref={sceneDivider} className="scene-divider" role="separator" tabIndex={0}
        aria-label="调整预览大小" aria-orientation={place === "stack" ? "horizontal" : "vertical"}
        aria-valuemin={reportedPercent(minPreviewPercent)} aria-valuemax={reportedPercent(maxPreviewPercent)}
        aria-valuenow={reportedPercent(shownShare)}
        onPointerDown={event=>{
          if (event.button !== 0) return;
          invalidatePresentation();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {id:contentHost.session!.id,share:contentHost.layout.share};
        }}
        onPointerMove={event=>{
          const current = drag.current;
          const bounds = sceneGrid.current?.getBoundingClientRect();
          if (!current || !bounds || current.id !== contentHost.session?.id
              || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const fraction = place === "stack" ? (bounds.bottom-event.clientY)/bounds.height
            : (bounds.right-event.clientX)/bounds.width;
          current.share = boundedShare(fraction*100);
          setDragShare(current.share);
        }}
        onPointerUp={event=>{
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const current = drag.current;
          drag.current = undefined;
          setDragShare(undefined);
          if (current?.id === contentHost.session?.id && current) contentHost.changeLayout(current.share);
        }}
        onLostPointerCapture={()=>{drag.current=undefined;setDragShare(undefined);}}
        onKeyDown={event=>{
          const wider = place === "stack" ? "ArrowUp" : "ArrowLeft";
          const smaller = place === "stack" ? "ArrowDown" : "ArrowRight";
          const next = event.key === "Home" ? 34 : event.key === "End" ? 66
            : event.key === wider ? shownShare+4 : event.key === smaller ? shownShare-4 : undefined;
          if (next !== undefined) {
            event.preventDefault();
            const requested = boundedShare(next);
            if (visibleShare(requested) !== shownShare) contentHost.changeLayout(requested);
          }
        }} />}
      {children}
    </div>
  </>;
}
