// Adapted from shadcn/ui New York (Radix).
import type { ComponentPropsWithRef } from "react";
import * as Slot from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./ui/cn";

const button = cva("ds-button inline-flex shrink-0 items-center justify-center gap-ui-2 rounded-ui border border-solid border-ui-line bg-ui-surface px-ui-2 font-medium text-ui-ink hover:bg-ui-fill disabled:opacity-55 [&_svg]:shrink-0", {
  variants: {
    variant: {
      default: "min-h-[34px]",
      quiet: "quiet min-h-[32px] border-transparent bg-transparent text-ui-muted hover:text-ui-ink",
      primary: "primary",
      bare: "",
    },
  },
  defaultVariants: { variant: "default" },
});

type Props = ComponentPropsWithRef<"button"> & VariantProps<typeof button> & { asChild?: boolean };

export function Button({ variant = "default", className, type = "button", asChild = false, ...props }: Props) {
  const Component = asChild ? Slot.Root : "button";
  return <Component data-slot="button" data-variant={variant} type={asChild ? undefined : type}
    className={cn(variant === "bare" ? undefined : button({variant}), className)} {...props} />;
}
