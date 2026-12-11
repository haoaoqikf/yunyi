// Adapted from shadcn/ui Resizable: the app owns persisted ratios and Surface placement.
import { Group, Panel, Separator, type GroupProps, type PanelProps, type SeparatorProps } from "react-resizable-panels";
import { cn } from "./cn";
export type { GroupImperativeHandle, Layout, LayoutChangedMeta } from "react-resizable-panels";
export function ResizablePanelGroup({className, ...props}: GroupProps) {
  return <Group data-slot="resizable-panel-group" className={cn("min-h-0 min-w-0", className)} {...props} />;
}
export function ResizablePanel(props: PanelProps) {
  return <Panel data-slot="resizable-panel" {...props} />;
}
export function ResizableHandle({className, ...props}: SeparatorProps) {
  return <Separator data-slot="resizable-handle" className={cn("relative shrink-0", className)} {...props} />;
}
