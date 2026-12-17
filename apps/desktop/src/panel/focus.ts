/** 焦点上送：面板把当前参数与选中项交给对话入口。 */

import { createContext, useContext } from "react";
import type { PanelFocus } from "../client";

type PanelFocusPublisher = {
  publish: (focus: PanelFocus | null) => void;
  revision: () => number;
};

export const PanelFocusContext = createContext<PanelFocusPublisher | null>(null);

export function usePanelFocus(): PanelFocusPublisher | null {
  return useContext(PanelFocusContext);
}
