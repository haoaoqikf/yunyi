import type { ComponentPropsWithRef } from "react";
import { Button as OpenUIButton } from "@openuidev/react-ui/Button";
import "@openuidev/react-ui/styles/button.css";

type ButtonProps = ComponentPropsWithRef<"button"> & {
  variant?: "default" | "quiet" | "primary";
};

export function Button({ variant = "default", className, type = "button", ...props }: ButtonProps) {
  const variantClass = variant === "default" ? "" : variant;
  return <OpenUIButton {...props} type={type} size="small"
    variant={variant === "primary" ? "primary" : variant === "quiet" ? "tertiary" : "secondary"}
    className={["ds-button", variantClass, className].filter(Boolean).join(" ")} />;
}
