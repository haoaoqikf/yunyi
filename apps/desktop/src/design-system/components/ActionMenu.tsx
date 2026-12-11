import * as Menu from "@radix-ui/react-dropdown-menu";
import { Icon } from "../icons/Icon";

type Action = { id: string; label: string; pressed?: boolean; run: () => void };

const item = "flex min-h-[32px] cursor-pointer items-center rounded-ui px-ui-2 py-ui-1 text-[13px]/[20px] outline-none data-highlighted:bg-ui-fill forced-colors:data-highlighted:outline data-[state=checked]:text-ui-accent";

export function ActionMenu({ label, actions }: { label: string; actions: Action[] }) {
  return <Menu.Root modal={false}>
    <Menu.Trigger type="button" aria-label={label}
      className="ml-auto grid size-[32px] min-h-0 shrink-0 cursor-pointer place-items-center rounded-ui border-0 bg-transparent p-0 text-ui-muted hover:bg-ui-fill hover:text-ui-ink transition-none data-[state=open]:bg-ui-fill data-[state=open]:text-ui-ink">
      <Icon name="more" />
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Content align="end" sideOffset={4} collisionPadding={8} className="z-[80] grid max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[132px] overflow-auto rounded-ui border border-solid border-ui-line bg-ui-surface p-ui-1 text-ui-ink shadow-[0_4px_16px_var(--shadow)] forced-colors:border-[ButtonText]">
        {actions.map(action => action.pressed === undefined
          ? <Menu.Item key={action.id} className={item} onSelect={action.run}>{action.label}</Menu.Item>
          : <Menu.CheckboxItem key={action.id} className={item} checked={action.pressed} onSelect={action.run}>{action.label}</Menu.CheckboxItem>)}
      </Menu.Content>
    </Menu.Portal>
  </Menu.Root>;
}
