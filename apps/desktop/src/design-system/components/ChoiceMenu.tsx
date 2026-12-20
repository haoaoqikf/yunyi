import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "./ui/overlay";
import "./form-controls.css";

/** A short, mutually exclusive set of actions with the shared menu keyboard behavior. */
export function ChoiceMenu({labelId, value, options, onValueChange, disabled = false}: {
  labelId: string; value: string; options: readonly string[]; onValueChange: (value: string) => void; disabled?: boolean;
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger ref={setTrigger} type="button" disabled={disabled} data-initial-focus
      aria-labelledby={`${labelId} ${labelId}-value`} className="ds-native-field ds-choice-trigger">
      <span id={`${labelId}-value`}>{value || "请选择"}</span>
      <ChevronDown size={15} aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" aria-labelledby={labelId} className="ds-choice-menu"
      container={trigger?.closest<HTMLElement>("[data-slot=dialog-content]") ?? undefined}>
      <DropdownMenuRadioGroup value={value} onValueChange={onValueChange}>
        {options.map(option => <DropdownMenuRadioItem key={option} value={option} className="ds-choice-item">
          <span>{option}</span>{value === option && <Check size={15} aria-hidden="true" />}
        </DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}
