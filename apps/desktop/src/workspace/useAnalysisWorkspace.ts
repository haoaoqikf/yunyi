import type { ResourceReference } from "../contracts/resource";
import type { TimelineData } from "../contracts/conversation";
import type { WorkbenchPatch, WorkbenchSnapshot, EvidenceLocation, StructuredSnapshot } from "../contracts/workspace";
import { useEffect, useState } from "react";
import { call, errorText } from "../client";
import { readWorkspaceTask, saveWorkspaceTask, readWorkspaceSources, saveWorkspaceSources, workspaceTaskKey, type WorkspaceProgress, type WorkspaceTask } from "../workspaceTask";
import { type RootWorkspace } from "../WorkspaceRoot";
import { jumpToPdfPage } from "../viewState";
import { rememberExecutionLocation } from "../workspaceStartup";
import type { ResultArrangement } from "../design-system/components/ResultBlocks";

export function useAnalysisWorkspace({
  data, loaded, online, analysisView, workspaceTaskRevision, invalidateNavigation, setNotice, refresh, openResource,
}: {
  data: TimelineData;
  loaded: boolean;
  online: boolean;
  analysisView: boolean;
  workspaceTaskRevision: React.RefObject<number>;
  invalidateNavigation: () => void;
  setNotice: (text: string) => void;
  refresh: () => Promise<TimelineData | undefined>;
  openResource: (resource: ResourceReference) => void;
}) {
  const [arrangements, setArrangements] = useState<ReadonlyMap<string, ResultArrangement>>(new Map());
  const [workspaceTask, setWorkspaceTask] = useState<WorkspaceTask | null>(readWorkspaceTask);
  function focusWorkspaceTask(task: WorkspaceTask | null) {
    workspaceTaskRevision.current++;
    if (task) rememberExecutionLocation();
    saveWorkspaceTask(task);
    setWorkspaceTask(task);
  }
  const [sourceScenes, setSourceScenes] = useState(readWorkspaceSources);
  const [recoveredWorkbench, setRecoveredWorkbench] = useState<WorkbenchSnapshot>();
  const [recoveredStructured, setRecoveredStructured] = useState<StructuredSnapshot>();
  const [missingWorkspace, setMissingWorkspace] = useState<WorkspaceTask>();
  const [evidenceByTask, setEvidenceByTask] = useState<Record<string, string>>({});
  const findWorkbench = (id: number) => data.workbenches?.find(bench => bench.id === id)
    ?? (recoveredWorkbench?.id === id ? recoveredWorkbench : undefined);
  const findStructured = (id: number) => data.structuredAnalyses?.find(item => item.id === id)
    ?? (recoveredStructured?.id === id ? recoveredStructured : undefined);
  const taskWorkbench = workspaceTask?.kind === "analysis" ? findWorkbench(workspaceTask.id) : undefined;
  const taskStructured = workspaceTask?.kind === "structured" ? findStructured(workspaceTask.id) : undefined;
  const evidenceVersion = taskStructured?.domain === "csv" ? taskStructured.version : undefined;
  const evidenceKey = taskStructured ? `${taskStructured.id}/${evidenceVersion ?? "current"}` : "";
  const evidenceRow = evidenceByTask[evidenceKey];
  useEffect(() => {
    if (!loaded || !online || workspaceTask?.kind !== "analysis" || taskWorkbench) return;
    let active = true;
    void call<WorkbenchSnapshot>("workbench.get", { id: workspaceTask.id })
      .then(snapshot => { if (active) setRecoveredWorkbench(snapshot); })
      .catch(() => { if (active) setMissingWorkspace(workspaceTask); });
    return () => { active = false; };
  }, [loaded, online, workspaceTask, taskWorkbench]);
  useEffect(() => {
    if (!loaded || !online || workspaceTask?.kind !== "structured"
        || data.structuredAnalyses?.some(snapshot => snapshot.id === workspaceTask.id)) return;
    let active = true;
    void call<{ structuredAnalyses: StructuredSnapshot[] }>("structured.get", { id: workspaceTask.id })
      .then(result => {
        if (active && result.structuredAnalyses[0]) setRecoveredStructured(result.structuredAnalyses[0]);
        else if (active) setMissingWorkspace(workspaceTask);
      })
      .catch(() => { if (active) setMissingWorkspace(workspaceTask); });
    return () => { active = false; };
  }, [loaded, online, workspaceTask, data.structuredAnalyses]);
  const selectedWorkspace: RootWorkspace | null = taskWorkbench ? { kind: "analysis", snapshot: taskWorkbench }
    : taskStructured ? { kind: "structured", snapshot: taskStructured } : null;
  const rootWorkspace = analysisView ? selectedWorkspace : null;
  const rawVisible = Boolean(workspaceTask && sourceScenes.includes(workspaceTaskKey(workspaceTask)));
  useEffect(() => { saveWorkspaceSources(sourceScenes); }, [sourceScenes]);

  function setTaskSourceVisible(visible: boolean, row?: string) {
    if (!rootWorkspace || !workspaceTask) return;
    invalidateNavigation();
    const key = workspaceTaskKey(workspaceTask);
    setSourceScenes(current => {
      if (current.includes(key) === visible) return current;
      const other = current.filter(item => item !== key);
      return visible ? [...other, key].slice(-24) : other;
    });
    if (evidenceKey && row && rootWorkspace.kind === "structured" && visible) {
      setEvidenceByTask(current => Object.fromEntries([...Object.entries(current).filter(([key]) => key !== evidenceKey),
        [evidenceKey, row]].slice(-24)));
    }
  }
  function arrangeResults(arrangement: ResultArrangement) {
    if (!rootWorkspace) return;
    invalidateNavigation();
    const key = workspaceTaskKey({ kind: rootWorkspace.kind, id: rootWorkspace.snapshot.id });
    setArrangements(old => old.get(key) === arrangement ? old : new Map(
      [...Array.from(old).filter(([id]) => id !== key), [key, arrangement] as const].slice(-24),
    ));
    if (rootWorkspace.kind === "analysis") setTaskSourceVisible(true);
  }
  function inspectRaw() {
    if (rootWorkspace?.kind === "analysis") setTaskSourceVisible(!rawVisible);
  }
  function inspectEvidence(key?: string) {
    if (rootWorkspace?.kind === "structured") setTaskSourceVisible(Boolean(key) || !rawVisible, key);
  }
  function openEvidenceResource(entry: EvidenceLocation) {
    if (!entry.resource) return;
    if (entry.page != null) jumpToPdfPage(entry.resource, entry.page);
    openResource(entry.resource);
  }
  async function structuredAction(action: string, payload: Record<string, string>) {
    if (!online || rootWorkspace?.kind !== "structured") return;
    const { id, version } = rootWorkspace.snapshot;
    try {
      await call("structured.action", { id, version, action, payload });
      await refresh();
    } catch (error) {
      setNotice(errorText(error));
      void refresh();
    }
  }
  // Multiple running jobs get a compact summary; their full input stays in the task board/history.
  const workspaceProgress: WorkspaceProgress[] = [
    ...(taskStructured?.status === "loading" ? [{
      key: workspaceTaskKey({ kind: "structured", id: taskStructured.id }), version: taskStructured.version, title: taskStructured.title, detail: `第 ${taskStructured.version} 版 · 正在核对材料`,
    }] : []),
    ...(taskWorkbench?.phase === "loading" ? [{
      key: workspaceTaskKey({ kind: "analysis", id: taskWorkbench.id }), version: taskWorkbench.version, title: "数据分析",
      detail: `已取回 ${Object.keys(taskWorkbench.series).length} / ${taskWorkbench.countries.length} 个序列`,
    }] : []),
  ];
  async function updateWorkbench(patch: WorkbenchPatch) {
    if (!taskWorkbench) return;
    const result = await call<{ applied: boolean; workbenches: WorkbenchSnapshot[] }>("workbench.update", {
      id: taskWorkbench.id, version: taskWorkbench.version, ...patch,
    });
    const latest = await refresh();
    if (!latest?.workbenches?.some(bench => bench.id === taskWorkbench.id)) setRecoveredWorkbench(result.workbenches[0]);
    if (!result.applied) throw new Error("筛选刚刚更新，请重试这个操作。");
  }

  return {
    workspaceTask, focusWorkspaceTask, taskStructured, taskWorkbench, selectedWorkspace, rootWorkspace,
    missingWorkspace, rawVisible, evidenceRow, arrangements, arrangeResults, setTaskSourceVisible,
    inspectRaw, inspectEvidence, openEvidenceResource, structuredAction, updateWorkbench, workspaceProgress,
  };
}
