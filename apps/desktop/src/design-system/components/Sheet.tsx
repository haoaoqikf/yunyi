import { useRef, type ReactNode } from "react";
import { DialogRoot, DialogContent } from "./ui/overlay";

export function Sheet({label, labelledBy, className, close, busy, children}: {
  label?: string; labelledBy?: string; className: string;
  close: () => void; busy?: boolean; children: ReactNode;
}) {
  const opener = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const content = useRef<HTMLDivElement>(null);
  return <DialogRoot open onOpenChange={(open) => { if (!open && !busy) close(); }}>
    <DialogContent ref={content} aria-label={label} aria-labelledby={labelledBy} aria-describedby={undefined}
        className={className}
        onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => { if (busy || event.isComposing) event.preventDefault(); }}
        onOpenAutoFocus={(event) => {
          const initial = content.current?.querySelector<HTMLElement>("[data-initial-focus]");
          if (initial) { event.preventDefault(); initial.focus({preventScroll: true}); }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current?.isConnected && !opener.current.closest("[hidden]") &&
              (document.activeElement === document.body || document.activeElement === content.current))
            opener.current.focus({preventScroll: true});
        }}>{children}</DialogContent>
  </DialogRoot>;
}
