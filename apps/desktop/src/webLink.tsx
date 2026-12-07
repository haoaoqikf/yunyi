import { createContext, useContext, type ComponentPropsWithoutRef } from "react";

export const WebLinkContext = createContext<((url: string) => void) | null>(null);

export function webUrl(value: string): string | null {
  if (value.length > 2048 || !/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!url.hostname || url.username || url.password || url.href.length > 2048) return null;
    return url.href;
  } catch { return null; }
}

/** Only a user activation can request navigation; rendering and streaming never do. */
export function WebLink({ href, children, ...props }: ComponentPropsWithoutRef<"a">) {
  const open = useContext(WebLinkContext);
  const url = href ? webUrl(href) : null;
  if (!url) return href?.startsWith("#") || href?.startsWith("mailto:")
    ? <a {...props} href={href}>{children}</a> : <span>{children}</span>;
  return <a {...props} href={url}
    onAuxClick={event => { if (event.button === 1) event.preventDefault(); }}
    onClick={event => {
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      open?.(url);
    }}>{children}</a>;
}
