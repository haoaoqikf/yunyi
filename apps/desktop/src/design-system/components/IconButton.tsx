import { Hint } from "./Hint";
import type { ComponentProps } from "react";
import { Icon, type IconName } from "../icons/Icon";
import { Button } from "./Button";

type Props = Omit<ComponentProps<typeof Button>, "children" | "aria-label"> & {
  label: string;
  icon: IconName;
  compact?: boolean;
};

export function IconButton({ label, icon, compact = false, variant = "quiet", ...props }: Props) {
  const button = <Button {...props} title={undefined} variant={variant} aria-label={label}>
    <Icon name={icon} size={compact ? "tiny" : "action"} />
  </Button>;
  return props.disabled ? button : <Hint label={props.title ?? label}>{button}</Hint>;
}
