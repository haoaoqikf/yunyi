import { useRef, type KeyboardEvent } from "react";
import { Icon } from "../icons/Icon";
import { Button } from "./Button";

type Action = { id: string; label: string; pressed?: boolean; run: () => void };

/** 原生 disclosure + 按钮，保留 Tab 顺序和关闭后的焦点；不把普通动作伪装成菜单栏。 */
export function ActionDisclosure({ label, actions }: { label: string; actions: Action[] }) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  function close() {
    summary.current?.focus({ preventScroll: true });
    if (details.current) details.current.open = false;
  }
  function onKey(event: KeyboardEvent<HTMLDetailsElement>) {
    if (!details.current) return;
    if (event.key === "Escape" && details.current.open) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = [...details.current.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    if (!buttons.length) return;
    event.preventDefault();
    details.current.open = true;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown"
      ? (current + 1) % buttons.length
      : (current < 0 ? buttons.length - 1 : (current - 1 + buttons.length) % buttons.length);
    buttons[next].focus();
  }
  return (
    <details ref={details} className="ds-action-disclosure"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }}
      onKeyDown={onKey}>
      <summary aria-label={label} title={label} ref={summary}><Icon name="more" /></summary>
      <div className="ds-action-list">
        {actions.map((action) =>
          <Button key={action.id} aria-pressed={action.pressed} onClick={() => { close(); action.run(); }}>
            {action.label}
          </Button>)}
      </div>
    </details>
  );
}
