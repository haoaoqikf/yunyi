import type { ComponentProps } from "react";
import { Icon, type IconName } from "../icons/Icon";
import { Button } from "./Button";

type Props = Omit<ComponentProps<typeof Button>, "children" | "aria-label"> & {
  label: string;
  icon: IconName;
  compact?: boolean;
};

export function IconButton({ label, icon, compact = false, variant = "quiet", ...props }: Props) {
  return <Button {...props} variant={variant} aria-label={label}>
    <Icon name={icon} size={compact ? "tiny" : "action"} />
  </Button>;
}
