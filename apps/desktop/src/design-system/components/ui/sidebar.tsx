// SidebarGroup/SidebarGroupLabel composition from shadcn/ui. The Surface manager owns its presence.
import type { ComponentPropsWithRef } from "react";
export function SidebarGroup(props: ComponentPropsWithRef<"section">) {
  return <section data-slot="sidebar-group" {...props} />;
}
export function SidebarGroupLabel(props: ComponentPropsWithRef<"h3">) {
  return <h3 data-slot="sidebar-group-label" {...props} />;
}
