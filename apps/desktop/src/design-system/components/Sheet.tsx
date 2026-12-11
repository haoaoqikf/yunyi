import { useRef, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";

export function Sheet({label, labelledBy, className, close, busy, children}: {
  label?: string; labelledBy?: string; className: string;
  close: () => void; busy?: boolean; children: ReactNode;
}) {
  const opener = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const content = useRef<HTMLDivElement>(null);
  return <Dialog.Root open onOpenChange={(open) => { if (!open && !busy) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[100] bg-[var(--overlay)]" />
      <Dialog.Content ref={content} aria-label={label} aria-labelledby={labelledBy} aria-describedby={undefined}
        className={`fixed inset-0 z-[101] m-auto h-fit outline-none ${className}`}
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
        }}>{children}</Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
