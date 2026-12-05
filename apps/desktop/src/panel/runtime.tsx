/** 面板运行器：状态值、派生值、依赖顺序与重置。 */

import {
  createContext,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Panel, PanelStateDecl, PanelValue } from "../client";
import { evaluate } from "./expr";
import type { PanelSelection } from "./selection";

export type PanelValues = Record<string, number | boolean>;
export type PanelScope = Record<string, number | boolean | null>;

export interface PanelRuntime {
  panel: Panel;
  values: PanelValues;
  selection: PanelSelection | null;
  select: (next: PanelSelection | null) => void;
  derived: Record<string, number | null>;
  scope: PanelScope;
  changed: boolean;
  interaction: number;
  set: (name: string, value: number | boolean) => void;
  reset: () => void;
  declaration: (name: string) => PanelStateDecl | undefined;
}

const Runtime = createContext<PanelRuntime | null>(null);

type Snapshot = { values: PanelValues; selection: PanelSelection | null };
interface PanelStore {
  subscribe: (notify: () => void) => () => void;
  snapshot: () => Snapshot;
  set: (name: string, value: number | boolean) => void;
  select: (next: PanelSelection | null) => void;
  reset: (defaults: PanelValues) => void;
}

function createStore(defaults: PanelValues): PanelStore {
  const listeners = new Set<() => void>();
  let state: Snapshot = { values: defaults, selection: null };
  const publish = (next: Snapshot) => {
    state = next;
    listeners.forEach(notify => notify());
  };
  return {
    subscribe: (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    snapshot: () => state,
    set: (name, value) => publish({ ...state, values: { ...state.values, [name]: value } }),
    select: (next) => { if (state.selection !== next) publish({ ...state, selection: next }); },
    reset: (values) => publish({ values, selection: null }),
  };
}

// 内嵌与右侧共用同一面板版本的状态；只在本进程内保留，避免写入敏感输入。
const shared = new Map<string, PanelStore>();
function sharedStore(key: string, initial: PanelStore) {
  let store = shared.get(key);
  if (store === undefined) {
    store = initial;
    shared.set(key, store);
  }
  return store;
}

export function PanelRuntimeProvider({
  panel,
  children,
  storageKey,
}: {
  panel: Panel;
  children: ReactNode;
  storageKey?: string;
}) {
  const defaults = useMemo(
    () =>
      Object.fromEntries(
        panel.state.map((item) => [item.name, item.default]),
      ) as PanelValues,
    [panel],
  );
  const [local] = useState(() => createStore(defaults));
  // 流式面板先在本地接收操作；最终消息编号到达后，把同一个 store 挂到版本键。
  // 后续节点或脚注到达不会重置用户已经拖动的参数。
  const store = storageKey ? sharedStore(storageKey, local) : local;
  // 共享状态可能由预览或旧消息恢复，只有本实例的显式操作才改变这个编号。
  const [interaction, setInteraction] = useState(0);
  const { values, selection } = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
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
      selection,
      select: (next) => {
        store.select(next);
        setInteraction((count) => count + 1);
      },
      derived,
      scope,
      changed: panel.state.some(
        (item) => values[item.name] !== item.default,
      ),
      interaction,
      set: (name, value) => {
        store.set(name, value);
        setInteraction((count) => count + 1);
      },
      reset: () => {
        store.reset(defaults);
        setInteraction((count) => count + 1);
      },
      declaration: (name) => panel.state.find((item) => item.name === name),
    };
  }, [panel, values, selection, defaults, store, interaction]);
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
