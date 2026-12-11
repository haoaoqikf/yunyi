// Adapted from shadcn/ui New York (Radix).
import type { ComponentPropsWithRef } from "react";
import * as Primitive from "@radix-ui/react-tabs";
import { cn } from "./ui/cn";

export function Tabs({ className, ...props }: ComponentPropsWithRef<typeof Primitive.Root>) {
  return <Primitive.Root data-slot="tabs" className={cn("flex min-w-0 flex-col gap-ui-2", className)} {...props} />;
}
export function TabsList({ className, ...props }: ComponentPropsWithRef<typeof Primitive.List>) {
  return <Primitive.List data-slot="tabs-list" className={cn("inline-flex w-fit items-center rounded-ui bg-ui-fill p-[3px] text-ui-muted", className)} {...props} />;
}
export function TabsTrigger({ className, ...props }: ComponentPropsWithRef<typeof Primitive.Trigger>) {
  return <Primitive.Trigger data-slot="tabs-trigger" className={cn("rounded-[6px] border-0 bg-transparent whitespace-nowrap text-ui-muted data-[state=active]:bg-[var(--canvas)] data-[state=active]:text-ui-ink data-[state=active]:shadow-[0_1px_2px_var(--shadow)]", className)} {...props} />;
}
export function TabsContent({ className, ...props }: ComponentPropsWithRef<typeof Primitive.Content>) {
  return <Primitive.Content data-slot="tabs-content" className={cn("min-w-0 flex-1", className)} {...props} />;
}
