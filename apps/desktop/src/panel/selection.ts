/** 面板里的选中项：图表数据点、表格行、时间线条目共用一份。 */

import { createContext, useContext } from "react";

export interface PanelSelection {
  path: string;
  label: string;
  itemIndex?: number;
  seriesIndex?: number;
  datumKey?: string;
  isCurrent?: (scope: import("./expr").Scope) => boolean;
}

export const SelectionContext = createContext<{
  selection: PanelSelection | null;
  select: (value: PanelSelection) => void;
}>({ selection: null, select: () => {} });

export function useSelection() {
  return useContext(SelectionContext);
}
