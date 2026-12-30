import type { WorkbenchSnapshot, WorkbenchUpdate, StructuredSnapshot, EvidenceLocation, StructuredAction } from "./contracts/workspace";
import type { ResultArrangement } from "./design-system/components/ResultBlocks";
import type { ReactNode } from "react";
import { ObjectivePopover } from "./design-system/components/ObjectivePopover";
import { WorkbenchResults } from "./DataWorkbench";
import { StructuredWorkspace } from "./StructuredWorkspace";
import "./workspace-root.css";

export type RootWorkspace = { kind: "analysis"; snapshot: WorkbenchSnapshot } | { kind: "structured"; snapshot: StructuredSnapshot };

const utcTimeLabel = (value: string) => value.replace("T", " ").replace(/Z$/, "");

export function WorkspaceObjective({ workspace }: { workspace: RootWorkspace }) {
  if (workspace.kind === "structured") {
    const { timeCoverage } = workspace.snapshot;
    return <ObjectivePopover label={workspace.snapshot.title}>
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
    </ObjectivePopover>;
  }
  const { snapshot } = workspace;
  const titles = { CHN: "中国", JPN: "日本", KOR: "韩国" } as const;
  const countries = snapshot.countries.map(country => titles[country]).join("、");
  const metric = snapshot.metric === "gdp" ? "人均 GDP" : "人均国民总收入";
  return <ObjectivePopover label={`${countries} · ${metric}`}>
      {snapshot.objective && <><strong>原问题</strong><p>{snapshot.objective}</p></>}
      <strong>当前条件</strong>
      <p>{countries} · {metric} · {snapshot.start}–{snapshot.end}</p>
  </ObjectivePopover>;
}

export function WorkspaceRoot({ workspace, update, rawVisible, onInspectRows, inspectEvidence, evidenceRow, openEvidence, structuredAction, response, arrangement }: {
  workspace: RootWorkspace;
  update: WorkbenchUpdate;
  rawVisible: boolean;
  onInspectRows: () => void;
  inspectEvidence: (key?: string) => void;
  evidenceRow?: string;
  openEvidence: (entry: EvidenceLocation) => void;
  structuredAction: StructuredAction;
  response?: ReactNode;
  arrangement?: ResultArrangement;
}) {
  return <section className="workspace-root-view" aria-label="数据分析工作空间"
    data-workspace-kind={workspace.kind} data-task-key={`${workspace.kind}-${workspace.snapshot.id}`}
    data-task-version={workspace.snapshot.version}>
    {workspace.kind === "analysis" ? <WorkbenchResults key={workspace.snapshot.id} snapshot={workspace.snapshot} update={update}
      rawVisible={rawVisible} onInspectRows={onInspectRows} response={response} arrangement={arrangement} />
      : <StructuredWorkspace key={workspace.snapshot.id} snapshot={workspace.snapshot}
        inspect={inspectEvidence} evidenceVisible={rawVisible} evidenceRow={evidenceRow} onOpen={openEvidence} action={structuredAction} response={response} arrangement={arrangement} />}
  </section>;
}
