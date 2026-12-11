// Adapted from shadcn/ui New York; keep platform input and browser validation.
import type { ComponentPropsWithRef } from "react";
import { cn } from "./ui/cn";

export function Input({ className, type, ...props }: ComponentPropsWithRef<"input">) {
  return <input type={type} data-slot="input" className={cn(
    "ds-input w-full min-w-0 rounded-ui border border-solid border-ui-line bg-[var(--field-surface)] px-ui-2 py-ui-1 text-ui-ink disabled:opacity-55",
    className,
  )} {...props} />;
}
