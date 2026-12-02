/** 面板运行器：状态值、派生值、依赖顺序与重置。 */

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Panel, PanelStateDecl, PanelValue } from "../client";
import { evaluate } from "./expr";

export type PanelValues = Record<string, number | boolean>;
export type PanelScope = Record<string, number | boolean | null>;

export interface PanelRuntime {
  panel: Panel;
  values: PanelValues;
  derived: Record<string, number | null>;
  scope: PanelScope;
  changed: boolean;
  set: (name: string, value: number | boolean) => void;
  reset: () => void;
  declaration: (name: string) => PanelStateDecl | undefined;
}

const Runtime = createContext<PanelRuntime | null>(null);

export function PanelRuntimeProvider({
  panel,
  children,
}: {
  panel: Panel;
  children: ReactNode;
}) {
  const defaults = useMemo(
    () =>
      Object.fromEntries(
        panel.state.map((item) => [item.name, item.default]),
      ) as PanelValues,
    [panel],
  );
  const [values, setValues] = useState<PanelValues>(defaults);
  const runtime = useMemo<PanelRuntime>(() => {
    // 核心已按依赖排好顺序，这里顺序求值即可。
    const scope: PanelScope = { ...values };
    const derived: Record<string, number | null> = {};
    for (const item of panel.computed) {
      const value = evaluate(item.ast, scope);
      const number = typeof value === "number" ? value : null;
      derived[item.name] = number;
      scope[item.name] = number;
    }
    return {
      panel,
      values,
      derived,
      scope,
      changed: panel.state.some(
        (item) => values[item.name] !== item.default,
      ),
      set: (name, value) =>
        setValues((current) => ({ ...current, [name]: value })),
      reset: () => setValues(defaults),
      declaration: (name) => panel.state.find((item) => item.name === name),
    };
  }, [panel, values, defaults]);
  return <Runtime.Provider value={runtime}>{children}</Runtime.Provider>;
}

export function usePanel(): PanelRuntime {
  const runtime = useContext(Runtime);
  if (runtime === null) throw new Error("面板节点必须放在 Panel 内渲染。");
  return runtime;
}

export function usePanelValue(value: PanelValue): number | boolean | null {
  const { scope } = usePanel();
  if (typeof value === "number") return value;
  return evaluate(value.ast, scope);
}
