import { useRef } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuItem, DropdownMenuCheckboxItem } from "./ui/overlay";
import { Hint } from "./Hint";
import { Icon } from "../icons/Icon";

type Action = { id: string; label: string; pressed?: boolean; run: (trigger: HTMLButtonElement | null) => void; transferFocus?: boolean };

const item = "flex min-h-[32px] cursor-pointer items-center rounded-ui px-ui-2 py-ui-1 text-[13px]/[20px] outline-none data-highlighted:bg-ui-fill forced-colors:data-highlighted:outline data-[state=checked]:text-ui-accent";

export function ActionMenu({ label, actions, previewKey }: { label: string; actions: Action[]; previewKey?: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const transfer = useRef(false);
  function select(action: Action) {
    transfer.current = Boolean(action.transferFocus);
    action.run(trigger.current);
  }
  return <DropdownMenu modal={false}>
    <Hint label={label}>
      <DropdownMenuTrigger ref={trigger} data-preview-trigger={previewKey} type="button" aria-label={label} className="figure-action">
        <Icon name="more" size="small" />
      </DropdownMenuTrigger>
    </Hint>
    <DropdownMenuContent align="end" onCloseAutoFocus={event => {
        if (transfer.current) event.preventDefault();
        transfer.current = false;
      }}>
        {actions.map(action => action.pressed === undefined
          ? <DropdownMenuItem key={action.id} className={item} onSelect={() => select(action)}>{action.label}</DropdownMenuItem>
          : <DropdownMenuCheckboxItem key={action.id} className={item} checked={action.pressed} onSelect={() => select(action)}>{action.label}</DropdownMenuCheckboxItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}
