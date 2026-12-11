// Adapted from shadcn/ui New York.
import type { ComponentPropsWithRef } from "react";
import { cn } from "./ui/cn";

export function Card({ className, ...props }: ComponentPropsWithRef<"section">) {
  return <section data-slot="card" role="region"
    className={cn("ds-card flex min-w-0 flex-col gap-ui-2", className)} {...props} />;
}
