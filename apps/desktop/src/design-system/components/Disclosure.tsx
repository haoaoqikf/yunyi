import * as Collapsible from "@radix-ui/react-collapsible";
import type { ReactNode } from "react";

export function Disclosure({label, children, className, defaultOpen, open, onOpenChange, selected, indicator = true}: {
  label: ReactNode; children: ReactNode; className?: string; defaultOpen?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; selected?: boolean; indicator?: boolean;
}) {
  return <Collapsible.Root data-slot="disclosure" className={className} data-selected={selected || undefined} defaultOpen={defaultOpen} open={open} onOpenChange={onOpenChange}>
    <Collapsible.Trigger className="disclosure-trigger" data-indicator={indicator || undefined}>{label}</Collapsible.Trigger>
    <Collapsible.Content>{children}</Collapsible.Content>
  </Collapsible.Root>;
}
