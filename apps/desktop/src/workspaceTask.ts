/** A focused task can outlive every view currently showing it. */
export type WorkspaceTask = { kind: "analysis" | "structured"; id: number };
export type WorkspaceProgress = { key: string; title: string; detail: string };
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
