import { WorkbenchResults, type WorkbenchSnapshot, type WorkbenchUpdate } from "./DataWorkbench";
import "./workspace-root.css";

export type RootWorkspace = { kind: "analysis"; snapshot: WorkbenchSnapshot };

export function WorkspaceObjective({ workspace }: { workspace: RootWorkspace }) {
  const { snapshot } = workspace;
  const titles = { CHN: "中国", JPN: "日本", KOR: "韩国" } as const;
  const countries = snapshot.countries.map(country => titles[country]).join("、");
  const metric = snapshot.metric === "gdp" ? "人均 GDP" : "人均国民总收入";
  return <details className="workspace-objective">
    <summary title="查看原问题和当前条件"><span>{countries} · {metric}</span><i aria-hidden="true" /></summary>
    <div className="workspace-objective-detail">
      {snapshot.objective && <><strong>原问题</strong><p>{snapshot.objective}</p></>}
      <strong>当前条件</strong>
      <p>{countries} · {metric} · {snapshot.start}–{snapshot.end}</p>
    </div>
  </details>;
}

export function WorkspaceRoot({ workspace, update, rawVisible, inlineRows, onInspectRows }: {
  workspace: RootWorkspace;
  update: WorkbenchUpdate;
  rawVisible: boolean;
  inlineRows: boolean;
  onInspectRows: () => void;
}) {
  return <section className="workspace-root-view" aria-label="数据分析工作空间"
    data-workspace-kind={workspace.kind} data-task-key={`${workspace.kind}-${workspace.snapshot.id}`}
    data-task-version={workspace.snapshot.version}>
    <WorkbenchResults key={workspace.snapshot.id} snapshot={workspace.snapshot} update={update}
      rawVisible={rawVisible} inlineRows={inlineRows} onInspectRows={onInspectRows} />
  </section>;
}
