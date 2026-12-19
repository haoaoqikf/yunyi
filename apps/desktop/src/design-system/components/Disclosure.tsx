import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/overlay";
import type { ReactNode } from "react";

export function Disclosure({label, children, className, defaultOpen, open, onOpenChange, selected, indicator = true, triggerLabel}: {
  label: ReactNode; children: ReactNode; className?: string; defaultOpen?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; selected?: boolean; indicator?: boolean; triggerLabel?: string;
}) {
  return <Collapsible data-slot="disclosure" className={className} data-selected={selected || undefined} defaultOpen={defaultOpen} open={open} onOpenChange={onOpenChange}>
    <CollapsibleTrigger className="disclosure-trigger" aria-label={triggerLabel} data-indicator={indicator || undefined}>{label}</CollapsibleTrigger>
    <CollapsibleContent>{children}</CollapsibleContent>
  </Collapsible>;
}
