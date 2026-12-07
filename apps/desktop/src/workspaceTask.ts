/** A focused task can outlive every view currently showing it. */
export type WorkspaceTask = { kind: "analysis" | "structured"; id: number };
export type WorkspaceProgress = { key: string; title: string; detail: string; version?: number };
const key = "yunyi.workspace-task";

export function readWorkspaceTask(): WorkspaceTask | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value && typeof value === "object" && "kind" in value && (value.kind === "analysis" || value.kind === "structured")
      && "id" in value && typeof value.id === "number" && Number.isSafeInteger(value.id) && value.id > 0)
      return { kind: value.kind, id: value.id };
  } catch { /* storage unavailable */ }
  return null;
}

export function saveWorkspaceTask(task: WorkspaceTask | null) {
  try {
    if (task) localStorage.setItem(key, JSON.stringify(task));
    else localStorage.removeItem(key);
  } catch { /* storage unavailable */ }
}

const viewKey = "yunyi.analysis-root-visible";

export function readAnalysisView() {
  try { return readWorkspaceTask() !== null && localStorage.getItem(viewKey) !== "false"; }
  catch { return false; }
}

export function saveAnalysisView(visible: boolean) {
  try { localStorage.setItem(viewKey, String(visible)); }
  catch { /* storage unavailable */ }
}

const sourcesKey = "yunyi.workspace-sources";
export function workspaceTaskKey(task: WorkspaceTask) {
  return `${task.kind}-${task.id}`;
}

/** Only remember that the user wanted their sources visible, never browser URLs or model payloads. */
export function readWorkspaceSources(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(sourcesKey) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string =>
      typeof item === "string" && /^(analysis|structured)-[1-9]\d{0,15}$/.test(item)).slice(-24) : [];
  } catch { return []; }
}

export function saveWorkspaceSources(keys: string[]) {
  try { localStorage.setItem(sourcesKey, JSON.stringify(keys.slice(-24))); }
  catch { /* The current session still remembers the view. */ }
}

const yearKey = "yunyi.workspace-readout";
function savedYears(): [number, number][] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(yearKey) ?? "[]");
    return Array.isArray(value) ? value.filter((entry): entry is [number, number] =>
      Array.isArray(entry) && entry.length === 2 && Number.isSafeInteger(entry[0]) &&
      entry[0] > 0 && Number.isInteger(entry[1]) && entry[1] >= 1960 && entry[1] <= 2200).slice(-24) : [];
  } catch { return []; }
}

export function readWorkspaceYear(id: number) {
  return savedYears().find(([task]) => task === id)?.[1] ?? null;
}

export function saveWorkspaceYear(id: number, year: number) {
  try {
    localStorage.setItem(yearKey, JSON.stringify([...savedYears().filter(([task]) => task !== id), [id, year]].slice(-24)));
  } catch { /* The readout still works in the current view. */ }
}
