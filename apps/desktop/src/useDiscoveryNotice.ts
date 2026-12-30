import type { DiscoveryItem } from "./contracts/conversation";
import { useCallback, useEffect, useRef, useState } from "react";

export const DISCOVERY_NOTICE_MS = 10_000;
const STORAGE = "yunyi.discovery.notice.v1";
const MAX_SEEN = 240;

function readSeen(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(-MAX_SEEN) : [];
  } catch { return []; }
}

function inForeground() {
  return document.visibilityState !== "hidden" && document.hasFocus();
}

/** Presentation history only: never changes the core inbox or its ignore state. */
export function useDiscoveryNotice(items: readonly DiscoveryItem[], allowed: boolean, reviewing: boolean) {
  const seen = useRef<string[] | null>(null);
  const [foreground, setForeground] = useState(inForeground);
  const [shown, setShown] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setForeground(inForeground());
    const blur = () => setForeground(false);
    window.addEventListener("focus", sync);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  useEffect(() => {
    if (!allowed || reviewing) setShown(current => current.length ? [] : current);
    if (!foreground || (!allowed && !reviewing) || !items.length) return;
    seen.current ??= readSeen();
    const incoming = items.map(item => item.id).filter(id => !seen.current!.includes(id));
    if (!incoming.length) return;
    seen.current = [...seen.current, ...incoming].slice(-MAX_SEEN);
    try { localStorage.setItem(STORAGE, JSON.stringify(seen.current)); } catch { /* in-memory dedupe still applies */ }
    if (allowed && !reviewing) {
      setShown(current => [...current, ...incoming].filter(id => items.some(item => item.id === id)));
    }
  }, [allowed, foreground, items, reviewing]);

  const close = useCallback(() => setShown(current => current.length ? [] : current), []);
  return {
    items: allowed && foreground && !reviewing ? items.filter(item => shown.includes(item.id)) : [],
    close,
  };
}
