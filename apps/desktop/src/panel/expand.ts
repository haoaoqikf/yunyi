import { createContext } from "react";
import type { Panel } from "../client";

export type PanelPreview = { part: Panel; messageId: number; block?: number };

/** The message and block anchor survive streaming-to-final replacement. */
export function panelKey(messageId: number, title: string, block?: number) {
  return JSON.stringify([messageId, block ?? null, title]);
}

export const PanelExpandContext = createContext<{
  open: PanelPreview | null;
  outlet: HTMLDivElement | null;
  show: (part: Panel, messageId: number, block?: number, trigger?: HTMLElement | null) => void;
} | null>(null);
