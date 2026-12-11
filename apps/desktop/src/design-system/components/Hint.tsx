import * as Tooltip from "@radix-ui/react-tooltip";
import type { ReactElement } from "react";

export const HintProvider = Tooltip.Provider;

export function Hint({label, children}: {label: string; children: ReactElement}) {
  return <Tooltip.Root>
    <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal>
      <Tooltip.Content sideOffset={6} collisionPadding={8}
        className="z-[120] max-w-[240px] rounded-ui border border-solid border-ui-line bg-ui-surface px-ui-2 py-ui-1 text-[13px] text-ui-ink shadow-[0_4px_16px_var(--shadow)]">
        {label}
      </Tooltip.Content>
    </Tooltip.Portal>
  </Tooltip.Root>;
}
