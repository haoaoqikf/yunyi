import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/overlay";
import type { ReactNode } from "react";

export function Disclosure({label, children, className, defaultOpen, open, onOpenChange, selected, indicator = true}: {
  label: ReactNode; children: ReactNode; className?: string; defaultOpen?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; selected?: boolean; indicator?: boolean;
}) {
  return <Collapsible data-slot="disclosure" className={className} data-selected={selected || undefined} defaultOpen={defaultOpen} open={open} onOpenChange={onOpenChange}>
    <CollapsibleTrigger className="disclosure-trigger" data-indicator={indicator || undefined}>{label}</CollapsibleTrigger>
    <CollapsibleContent>{children}</CollapsibleContent>
  </Collapsible>;
}
