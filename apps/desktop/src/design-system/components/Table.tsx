// Adapted from shadcn/ui New York. Responsive layout and data stay with the consumer.
import type { ComponentPropsWithRef } from "react";
import { cn } from "./ui/cn";

export function Table(props: ComponentPropsWithRef<"table">) {
  return <div data-slot="table-container" className="relative w-full min-w-0"><table data-slot="table" {...props} /></div>;
}
export function TableHeader(props: ComponentPropsWithRef<"thead">) {
  return <thead data-slot="table-header" {...props} />;
}
export function TableBody(props: ComponentPropsWithRef<"tbody">) {
  return <tbody data-slot="table-body" {...props} />;
}
export function TableRow(props: ComponentPropsWithRef<"tr">) {
  return <tr data-slot="table-row" {...props} />;
}
export function TableHead({className, align, ...props}: ComponentPropsWithRef<"th"> & {align?: "left" | "right"}) {
  return <th data-slot="table-head" data-align={align} className={cn("align-middle", className)} {...props} />;
}
export function TableCell({className, align, ...props}: ComponentPropsWithRef<"td"> & {align?: "left" | "right"}) {
  return <td data-slot="table-cell" data-align={align} className={cn("align-middle", className)} {...props} />;
}
