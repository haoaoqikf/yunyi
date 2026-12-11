// Adapted from shadcn/ui Accordion and Switch (Radix).
import { useId } from "react";
import * as Accordion from "@radix-ui/react-accordion";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { Icon } from "../icons/Icon";
import "./panel-controls.css";

export function ToggleInput({ label, checked, change }: {
  label: string; checked: boolean; change: (checked: boolean) => void;
}) {
  const id = useId();
  return <label className="flex items-center gap-ui-2" htmlFor={id}>
    <SwitchPrimitive.Root id={id} data-slot="switch" className="ds-switch" checked={checked} onCheckedChange={change}>
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className="pointer-events-none block rounded-full" />
    </SwitchPrimitive.Root>
    <span>{label}</span>
  </label>;
}

export function Disclosures({ items }: { items: { label: string; detail: string }[] }) {
  return <Accordion.Root data-slot="accordion" type="multiple" className="ds-disclosures">
    {items.map((item, i) => <Accordion.Item data-slot="accordion-item" key={i} value={String(i)}>
      <Accordion.Header className="m-0 flex">
        <Accordion.Trigger data-slot="accordion-trigger" className="group flex w-full min-w-0 items-center gap-ui-2 border-0 bg-transparent px-ui-2 py-ui-1 text-start">
          <span aria-hidden="true" className="ds-disclosure-index">{String(i + 1).padStart(2, "0")}</span>
          <span className="min-w-0 flex-1">{item.label}</span>
          <span className="shrink-0 group-data-[state=open]:rotate-180"><Icon name="down" size="tiny" /></span>
        </Accordion.Trigger>
      </Accordion.Header>
      <Accordion.Content data-slot="accordion-content" className="px-ui-2 pb-ui-2"><p>{item.detail}</p></Accordion.Content>
    </Accordion.Item>)}
  </Accordion.Root>;
}
