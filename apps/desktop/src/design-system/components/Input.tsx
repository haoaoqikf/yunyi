import type { ComponentPropsWithRef } from "react";
import { Input as OpenUIInput } from "@openuidev/react-ui/Input";
import "@openuidev/react-ui/styles/input.css";

type Props = ComponentPropsWithRef<typeof OpenUIInput>;
export function Input({ size = "small", className, ...props }: Props) {
  return <OpenUIInput {...props} size={size} className={["ds-input", className].filter(Boolean).join(" ")} />;
}
