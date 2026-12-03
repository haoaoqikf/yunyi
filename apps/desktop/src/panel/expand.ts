import { createContext } from "react";
import type { Panel } from "../client";

/** 把同一面板放到右侧继续操作；内嵌与右侧共享参数状态。 */
export const PanelExpandContext = createContext<
  ((panel: Panel, messageId?: number) => void) | null
>(null);
