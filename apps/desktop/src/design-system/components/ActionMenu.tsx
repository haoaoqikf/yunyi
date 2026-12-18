import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuItem, DropdownMenuCheckboxItem } from "./ui/overlay";
import { Hint } from "./Hint";
import { Icon } from "../icons/Icon";

type Action = { id: string; label: string; pressed?: boolean; run: () => void };

const item = "flex min-h-[32px] cursor-pointer items-center rounded-ui px-ui-2 py-ui-1 text-[13px]/[20px] outline-none data-highlighted:bg-ui-fill forced-colors:data-highlighted:outline data-[state=checked]:text-ui-accent";

export function ActionMenu({ label, actions }: { label: string; actions: Action[] }) {
  return <DropdownMenu modal={false}>
    <Hint label={label}>
      <DropdownMenuTrigger type="button" aria-label={label} className="figure-action">
        <Icon name="more" size="small" />
      </DropdownMenuTrigger>
    </Hint>
    <DropdownMenuContent align="end">
        {actions.map(action => action.pressed === undefined
          ? <DropdownMenuItem key={action.id} className={item} onSelect={action.run}>{action.label}</DropdownMenuItem>
          : <DropdownMenuCheckboxItem key={action.id} className={item} checked={action.pressed} onSelect={action.run}>{action.label}</DropdownMenuCheckboxItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}
