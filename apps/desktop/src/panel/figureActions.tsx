import { createContext, useContext, useRef } from "react";
import { Ellipsis } from "lucide-react";

export const FigureActionsContext = createContext<(() => void) | null>(null);
export const FigureTitleContext = createContext<string | undefined>(undefined);

/** 原生可聚焦 disclosure；用户点击后才显示工具或切到侧栏。 */
export function FigureActions({ label, disclosure, open, toggle }: {
  label: string; disclosure: string; open: boolean; toggle: () => void;
}) {
  const expand = useContext(FigureActionsContext);
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const run = (action: () => void) => {
    // 开侧栏之前把焦点还给触发器，App 才能在关闭预览后还原到正确位置。
    summary.current?.focus({ preventScroll: true });
    if (menu.current) menu.current.open = false;
    action();
  };
  return (
    <details
      ref={menu}
      className="figure-actions"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && menu.current?.open) {
          event.preventDefault();
          event.stopPropagation();
          menu.current.open = false;
          summary.current?.focus({ preventScroll: true });
        }
      }}
    >
      <summary aria-label={label} title={label} ref={summary}>
        <Ellipsis size={18} aria-hidden="true" />
      </summary>
      <div className="figure-menu">
        <button type="button" aria-pressed={open} onClick={() => run(toggle)}>{disclosure}</button>
        {expand && <button type="button" onClick={() => run(expand)}>在右侧打开</button>}
      </div>
    </details>
  );
}
