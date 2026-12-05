import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@openuidev/react-ui/Accordion";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@openuidev/react-ui/Select";
import { SwitchItem } from "@openuidev/react-ui/SwitchItem";
import "@openuidev/react-ui/styles/accordion.css";
import "@openuidev/react-ui/styles/select.css";
import "@openuidev/react-ui/styles/switchItem.css";
import "./panel-controls.css";

export function ChoiceInput({ label, value, options, change }: {
  label: string; value: number; options: { label: string; value: number }[]; change: (value: number) => void;
}) {
  return <div className="panel-input">
    <span className="panel-input-label">{label}</span>
    <Select value={String(value)} onValueChange={(next) => change(Number(next))}>
      <SelectTrigger className="ds-choice" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent position="popper">
        {options.map(option => <SelectItem key={option.value} value={String(option.value)}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  </div>;
}

export function ToggleInput({ label, checked, change }: {
  label: string; checked: boolean; change: (checked: boolean) => void;
}) {
  return <SwitchItem className="ds-switch" label={label} checked={checked} onChange={change} />;
}

export function Disclosures({ items }: { items: { label: string; detail: string }[] }) {
  return <Accordion type="multiple" variant="clear" className="ds-disclosures">
    {items.map((item, i) => <AccordionItem key={i} value={String(i)}>
      <AccordionTrigger icon={<span aria-hidden="true" className="ds-disclosure-index">{String(i + 1).padStart(2, "0")}</span>}
        text={item.label} />
      <AccordionContent><p>{item.detail}</p></AccordionContent>
    </AccordionItem>)}
  </Accordion>;
}
