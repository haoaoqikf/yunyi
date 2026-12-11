import type { ComponentPropsWithRef } from "react";

type Props = ComponentPropsWithRef<"textarea"> & { variant?: "default" | "composer" };

/** 组合输入、提交快捷键与附件仍由调用方决定。 */
export function Textarea({ variant = "default", className, ...props }: Props) {
  return <textarea data-slot="textarea" {...props} data-variant={variant}
    className={["ds-textarea", className].filter(Boolean).join(" ")} />;
}
