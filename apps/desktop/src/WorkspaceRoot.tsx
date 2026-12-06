import { WorkbenchResults, type WorkbenchSnapshot, type WorkbenchUpdate } from "./DataWorkbench";
import { StructuredWorkspace, type StructuredSnapshot, type EvidenceLocation, type StructuredAction } from "./StructuredWorkspace";
import "./workspace-root.css";

export type RootWorkspace = { kind: "analysis"; snapshot: WorkbenchSnapshot } | { kind: "structured"; snapshot: StructuredSnapshot };

const utcTimeLabel = (value: string) => value.replace("T", " ").replace(/Z$/, "");

export function WorkspaceObjective({ workspace }: { workspace: RootWorkspace }) {
  if (workspace.kind === "structured") {
    const { timeCoverage } = workspace.snapshot;
    return <details className="workspace-objective">
      <summary title="查看原问题"><span>{workspace.snapshot.title}</span><i aria-hidden="true" /></summary>
      <div className="workspace-objective-detail">
        <strong>原问题</strong><p>{workspace.snapshot.objective}</p>
        <strong>当前版本</strong><p>第 {workspace.snapshot.version} 版</p>
        {timeCoverage && <>
          <strong>记录时间范围（UTC）</strong>
          <p>
            <time dateTime={timeCoverage.start}>{utcTimeLabel(timeCoverage.start)}</time>
            {timeCoverage.start !== timeCoverage.end && <>
              {" 至 "}<time dateTime={timeCoverage.end}>{utcTimeLabel(timeCoverage.end)}</time>
            </>}
            <br />{timeCoverage.column} · 每 {timeCoverage.bucketMinutes} 分钟分组
          </p>
        </>}
        {workspace.snapshot.selection?.deadline && workspace.snapshot.selection && <>
          <strong>当前条件</strong>
          <p>截止 {workspace.snapshot.selection.deadline} · {workspace.snapshot.selection.includeSubstitutes ? "计入已签批的替代料" : "不计替代料"}</p>
          {Object.entries(workspace.snapshot.selection.inboundOverrides ?? {}).map(([id, date]) => <p key={id}>{id}：按 {date} 到货</p>)}
        </>}
      </div>
    </details>;
  }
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

export function WorkspaceRoot({ workspace, update, rawVisible, inlineRows, onInspectRows, inspectEvidence, evidenceRow, openEvidence, structuredAction }: {
  workspace: RootWorkspace;
  update: WorkbenchUpdate;
  rawVisible: boolean;
  inlineRows: boolean;
  onInspectRows: () => void;
  inspectEvidence: (key?: string) => void;
  evidenceRow?: string;
  openEvidence: (entry: EvidenceLocation) => void;
  structuredAction: StructuredAction;
}) {
  return <section className="workspace-root-view" aria-label="数据分析工作空间"
    data-workspace-kind={workspace.kind} data-task-key={`${workspace.kind}-${workspace.snapshot.id}`}
    data-task-version={workspace.snapshot.version}>
    {workspace.kind === "analysis" ? <WorkbenchResults key={workspace.snapshot.id} snapshot={workspace.snapshot} update={update}
      rawVisible={rawVisible} inlineRows={inlineRows} onInspectRows={onInspectRows} />
      : <StructuredWorkspace key={workspace.snapshot.id} snapshot={workspace.snapshot}
        inspect={inspectEvidence} inlineEvidence={inlineRows} evidenceRow={evidenceRow} onOpen={openEvidence} action={structuredAction} />}
  </section>;
}
