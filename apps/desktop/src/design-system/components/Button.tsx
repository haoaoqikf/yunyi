import type { ComponentPropsWithRef } from "react";

type ButtonProps = ComponentPropsWithRef<"button"> & {
  variant?: "default" | "quiet" | "primary";
};

export function Button({ variant = "default", className, type = "button", ...props }: ButtonProps) {
  const variantClass = variant === "default" ? "" : variant;
  return <button {...props} type={type}
    className={["ds-button", variantClass, className].filter(Boolean).join(" ")} />;
}
