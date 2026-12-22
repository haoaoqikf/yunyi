// Adapted shadcn/ui Radix overlays. Business action and focus policy live in the callers.
import type { ComponentPropsWithRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import * as Tooltip from "@radix-ui/react-tooltip";
import * as Disclosure from "@radix-ui/react-collapsible";
import { cn } from "./cn";

const surface = "overflow-auto rounded-ui border border-solid border-ui-line bg-ui-surface p-ui-1 text-ui-ink shadow-[0_4px_16px_var(--shadow)] forced-colors:border-[ButtonText]";
export const DialogRoot = Dialog.Root;
export function DialogContent({ className, children, ...props }: ComponentPropsWithRef<typeof Dialog.Content>) {
  return <Dialog.Portal>
    <Dialog.Overlay data-slot="dialog-overlay" className="fixed inset-0 z-[100] bg-[var(--overlay)]" />
    <Dialog.Content data-slot="dialog-content" className={cn("fixed inset-0 z-[101] m-auto h-fit outline-none", className)}
      aria-describedby={undefined} {...props}>{children}</Dialog.Content>
  </Dialog.Portal>;
}
export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;
export const DropdownMenuItem = Menu.Item;
export const DropdownMenuCheckboxItem = Menu.CheckboxItem;
export const DropdownMenuRadioGroup = Menu.RadioGroup;
export const DropdownMenuRadioItem = Menu.RadioItem;
export function DropdownMenuContent({ className, container, ...props }: ComponentPropsWithRef<typeof Menu.Content> & {container?: HTMLElement}) {
  return <Menu.Portal container={container}><Menu.Content data-slot="dropdown-menu-content" sideOffset={4} collisionPadding={8}
    className={cn("z-[80] grid max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[132px]", surface, className)} {...props} /></Menu.Portal>;
}
export const PopoverRoot = Popover.Root;
export const PopoverTrigger = Popover.Trigger;
export function PopoverContent({ className, ...props }: ComponentPropsWithRef<typeof Popover.Content>) {
  return <Popover.Portal><Popover.Content data-slot="popover-content" sideOffset={4} collisionPadding={12}
    className={cn("z-[80] max-h-[var(--radix-popover-content-available-height)] w-[min(390px,calc(100vw-24px))]", surface, className)}
    {...props} /></Popover.Portal>;
}
export const TooltipProvider = Tooltip.Provider;
export const TooltipRoot = Tooltip.Root;
export const TooltipTrigger = Tooltip.Trigger;
export function TooltipContent({ className, ...props }: ComponentPropsWithRef<typeof Tooltip.Content>) {
  return <Tooltip.Portal><Tooltip.Content data-slot="tooltip-content" sideOffset={6} collisionPadding={8}
    className={cn("z-[120] max-w-[240px] px-ui-2 text-[13px]", surface, className)} {...props} /></Tooltip.Portal>;
}
export const Collapsible = Disclosure.Root;
export const CollapsibleTrigger = Disclosure.Trigger;
export const CollapsibleContent = Disclosure.Content;
