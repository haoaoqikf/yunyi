import * as Popover from "@radix-ui/react-popover";
import { Icon } from "../icons/Icon";
import type { ReactNode } from "react";

export function ObjectivePopover({label, children}: {label: string; children: ReactNode}) {
  return <div className="workspace-objective">
    <Popover.Root>
      <Popover.Trigger type="button" title="查看原问题和当前条件"
        className="group flex max-w-full cursor-pointer items-center gap-ui-2 rounded-ui border-0 bg-transparent p-ui-2 text-ui-muted hover:bg-ui-fill hover:text-ui-ink">
        <span className="min-w-0 truncate">{label}</span><span className="inline-flex shrink-0 group-data-[state=open]:rotate-180"><Icon name="down" size="tiny" /></span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content aria-label="原问题和当前条件" align="start" sideOffset={4} collisionPadding={12}
          className="workspace-objective-detail z-[80] max-h-[var(--radix-popover-content-available-height)] w-[min(390px,calc(100vw-24px))] overflow-auto rounded-[var(--radius-2)] border border-solid border-ui-line bg-ui-surface p-ui-4 text-ui-ink shadow-[var(--field-shadow)]">
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </div>;
}
