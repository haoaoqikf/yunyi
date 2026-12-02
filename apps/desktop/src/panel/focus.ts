/** 焦点上送：面板把当前参数与选中项交给对话入口。 */

import { createContext, useContext } from "react";
import type { PanelFocus } from "../client";

export type PublishPanelFocus = (focus: PanelFocus | null) => void;

export const PanelFocusContext = createContext<PublishPanelFocus | null>(null);

export function usePanelFocus(): PublishPanelFocus | null {
  return useContext(PanelFocusContext);
}
