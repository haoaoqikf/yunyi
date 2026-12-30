import type { Panel, PanelStateDecl, PanelValue, PanelInputValue } from "../contracts/panel";
/** 面板运行器：状态值、派生值、依赖顺序与重置。 */

import {
  createContext,
  useContext,
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { sameInput, validInput } from "./controls";
import { evaluate } from "./expr";
import { usePanelFocus } from "./focus";
import type { PanelSelection } from "./selection";

export type PanelValues = Record<string, PanelInputValue>;
export type PanelScope = Record<string, number | boolean | null>;

interface ChartReadoutStore {
  subscribe: (notify: () => void) => () => void;
  read: (path: string) => boolean;
  set: (path: string, open: boolean | ((current: boolean) => boolean)) => void;
}

export interface PanelRuntime {
  chartReadouts: ChartReadoutStore;
  panel: Panel;
  values: PanelValues;
  selection: PanelSelection | null;
  select: (next: PanelSelection | null) => void;
  derived: Record<string, number | null>;
  scope: PanelScope;
  changed: boolean;
  interaction: { id: number; focusRevision: number };
  set: (name: string, value: PanelInputValue) => void;
  reset: () => void;
  declaration: (name: string) => PanelStateDecl | undefined;
}

const Runtime = createContext<PanelRuntime | null>(null);

type Snapshot = { values: PanelValues; selection: PanelSelection | null; revision: number };
interface PanelStore {
  chartReadouts: ChartReadoutStore;
  subscribe: (notify: () => void) => () => void;
  snapshot: () => Snapshot;
  set: (name: string, value: PanelInputValue) => void;
  select: (next: PanelSelection | null, matches?: (values: PanelValues) => boolean) => void;
  reset: (defaults: PanelValues) => void;
  compareSet: (revision: number, name: string, value: number) => boolean;
}

function createStore(defaults: PanelValues): PanelStore {
  const listeners = new Set<() => void>();
  // Viewing a chart table is display state, not a parameter edit or point selection.
  const readoutListeners = new Set<() => void>();
  const openReadouts = new Set<string>();
  const chartReadouts: ChartReadoutStore = {
    subscribe: notify => {
      readoutListeners.add(notify);
      return () => { readoutListeners.delete(notify); };
    },
    read: path => openReadouts.has(path),
    set: (path, choice) => {
      const previous = openReadouts.has(path);
      const open = typeof choice === "function" ? choice(previous) : choice;
      if (open === previous) return;
      if (open) openReadouts.add(path);
      else openReadouts.delete(path);
      readoutListeners.forEach(notify => notify());
    },
  };
  let state: Snapshot = { values: defaults, selection: null, revision: 0 };
  const publish = (next: Omit<Snapshot, "revision">) => {
    state = { ...next, revision: state.revision + 1 };
    listeners.forEach(notify => notify());
  };
  let selectionMatches: ((values: PanelValues) => boolean) | undefined;
  function replaceValues(values: PanelValues) {
    const keep = !selectionMatches || selectionMatches(values);
    if (!keep) selectionMatches = undefined;
    publish({ values, selection: keep ? state.selection : null });
  }
  return {
    chartReadouts,
    subscribe: (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    snapshot: () => state,
    compareSet: (revision, name, value) => {
      if (state.revision !== revision || typeof state.values[name] !== "number") return false;
      if (state.values[name] !== value) replaceValues({ ...state.values, [name]: value });
      return true;
    },
    set: (name, value) => replaceValues({ ...state.values, [name]: value }),
    select: (next, matches) => {
      selectionMatches = matches;
      if (state.selection !== next) publish({ ...state, selection: next });
    },
    reset: (values) => {
      selectionMatches = undefined;
      publish({ values, selection: null });
    },
  };
}

// 内嵌与右侧共用同一面板版本的状态；只在本进程内保留，避免写入敏感输入。
const shared = new Map<string, PanelStore>();
export function preparePanelChange(key: string, name: string) {
  const store = shared.get(key);
  if (!store || typeof store.snapshot().values[name] !== "number") return undefined;
  const revision = store.snapshot().revision;
  return { revision, apply: (value: number) => store.compareSet(revision, name, value) };
}

function sharedStore(key: string, initial: PanelStore) {
  let store = shared.get(key);
  if (store === undefined) {
    store = initial;
    shared.set(key, store);
  }
  return store;
}

function resolveScope(panel: Panel, values: PanelValues) {
  // 核心已按依赖排好顺序，这里顺序求值即可。
  const scope: PanelScope = Object.fromEntries(Object.entries(values).filter(([,v])=>typeof v==="number" || typeof v==="boolean")) as PanelScope;
  const derived: Record<string, number | null> = {};
  for (const item of panel.computed) {
    const value = evaluate(item.ast, scope);
    const number = typeof value === "number" ? value : null;
    derived[item.name] = number;
    scope[item.name] = number;
  }
  return {scope, derived};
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
  const [interaction, setInteraction] = useState({ id: 0, focusRevision: 0 });
  const focus = usePanelFocus();
  const { values, selection } = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const runtime = useMemo<PanelRuntime>(() => {
    const {scope, derived} = resolveScope(panel, values);
    function recordInteraction() {
      const focusRevision = focus?.revision() ?? 0;
      setInteraction(({ id }) => ({ id: id + 1, focusRevision }));
    }
    return {
      chartReadouts: store.chartReadouts,
      panel,
      values,
      selection,
      select: (next) => {
        const isCurrent = next?.isCurrent;
        store.select(next, isCurrent ? updated => isCurrent(resolveScope(panel, updated).scope) : undefined);
        recordInteraction();
      },
      derived,
      scope,
      changed: panel.state.some(
        (item) => !sameInput(values[item.name], item.default),
      ),
      interaction,
      set: (name, value) => {
        const declaration = panel.state.find(item=>item.name===name);
        if (!declaration || !validInput(declaration,value) || sameInput(values[name],value)) return;
        // Clear only selections on the filtered view whose projection is changing.
        // Numeric/boolean selections still use the original value-aware check.
        if (selection) {
          let target = panel.layout;
          for (const index of selection.path ? selection.path.split(".") : []) {
            if (!("children" in target) || !target.children[Number(index)]) break;
            target = target.children[Number(index)];
          }
          if ("filters" in target && target.filters?.some(filter=>filter.bind===name)) store.select(null);
        }
        store.set(name, value);
        recordInteraction();
      },
      reset: () => {
        store.reset(defaults);
        recordInteraction();
      },
      declaration: (name) => panel.state.find((item) => item.name === name),
    };
  }, [panel, values, selection, defaults, store, interaction, focus]);
  return <Runtime.Provider value={runtime}>{children}</Runtime.Provider>;
}

export function usePanel(): PanelRuntime {
  const runtime = useContext(Runtime);
  if (runtime === null) throw new Error("面板节点必须放在 Panel 内渲染。");
  return runtime;
}

/** Exposes one chart's disclosure across view remounts, without publishing panel focus. */
export function useChartReadout(path: string) {
  const {chartReadouts} = usePanel();
  const snapshot = useCallback(() => chartReadouts.read(path),[chartReadouts,path]);
  const open = useSyncExternalStore(chartReadouts.subscribe,snapshot,snapshot);
  return [open,(next: boolean | ((current: boolean) => boolean)) => chartReadouts.set(path,next)] as const;
}

export function usePanelValue(value: PanelValue): number | boolean | null {
  const { scope } = usePanel();
  if (typeof value === "number") return value;
  return evaluate(value.ast, scope);
}
