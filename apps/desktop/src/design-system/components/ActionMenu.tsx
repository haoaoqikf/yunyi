import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuItem, DropdownMenuCheckboxItem } from "./ui/overlay";
import { Icon } from "../icons/Icon";

type Action = { id: string; label: string; pressed?: boolean; run: () => void };

const item = "flex min-h-[32px] cursor-pointer items-center rounded-ui px-ui-2 py-ui-1 text-[13px]/[20px] outline-none data-highlighted:bg-ui-fill forced-colors:data-highlighted:outline data-[state=checked]:text-ui-accent";

export function ActionMenu({ label, actions }: { label: string; actions: Action[] }) {
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger type="button" aria-label={label}
      className="ml-auto grid size-[32px] min-h-0 shrink-0 cursor-pointer place-items-center rounded-ui border-0 bg-transparent p-0 text-ui-muted hover:bg-ui-fill hover:text-ui-ink transition-none data-[state=open]:bg-ui-fill data-[state=open]:text-ui-ink">
      <Icon name="more" />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
        {actions.map(action => action.pressed === undefined
          ? <DropdownMenuItem key={action.id} className={item} onSelect={action.run}>{action.label}</DropdownMenuItem>
          : <DropdownMenuCheckboxItem key={action.id} className={item} checked={action.pressed} onSelect={action.run}>{action.label}</DropdownMenuCheckboxItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}
