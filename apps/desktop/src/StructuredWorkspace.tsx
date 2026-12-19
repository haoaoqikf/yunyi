import type { ReactNode } from "react";
import { ResultBlocks, type ResultArrangement } from "./design-system/components/ResultBlocks";
import { ContentComparison } from "./design-system/components/ContentComparison";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "./design-system/components/Table";
import { Disclosure } from "./design-system/components/Disclosure";
import { WebLink } from "./webLink";
import { lazy, Suspense, useId, useLayoutEffect, useRef, useState } from "react";
import { call, type Panel, type ResourceReference } from "./client";
import { SpatialEvidence, type SpatialEvidenceProjection } from "./SpatialEvidence";
import { Button } from "./design-system/components/Button";
import { Select } from "./design-system/components/FormControls";
import { Input } from "./design-system/components/Input";
import { CsvLocationMap, type CsvGeography } from "./CsvLocationMap";
import { CompactTableRecord, tableSummaryColumn } from "./Table";
import { useResourceUrl } from "./resource";
import "./structured-workspace.css";

const ReadOnlyPanel = lazy(() => import("./Panel").then(module => ({ default: module.PanelCard })));

export type EvidenceLocation = {
  label: string;
  locator: string;
  excerpt?: string;
  resource?: ResourceReference;
  page?: number;
  sha256?: string;
};

export type StructuredSnapshot = {
  id: number;
  version: number;
  title: string;
  objective: string;
  acceptsAppend?: boolean;
  domain?: string;
  status: "loading" | "complete" | "partial" | "failed";
  columns: { key: string; label: string }[];
  rows: { key: string; values: Record<string, string | number>; evidence: EvidenceLocation[]; regionKey?: string | null }[];
  evidence?: EvidenceLocation[];
  audit?: EvidenceLocation[];
  selection?: { deadline?: string; includeSubstitutes?: boolean; inboundOverrides?: Record<string, string> } & Partial<CsvSelection>;
  state?: { csv?: { columns: string[] } };
  summary?: string;
  timeCoverage?: { column: string; start: string; end: string; bucketMinutes: number };
  export?: ResourceReference;
  visual?: Panel;
  geography?: CsvGeography;
  visualEvidence?: { path: string; index: number; rowKey: string }[];
  spatial?: SpatialEvidenceProjection & { selectAction?: string; selectRegionAction?: string; retryAction?: string };
  notices?: { key: string; text: string; note?: string; action?: WorkspaceControl }[];
  batchReminders?: { id: string; title: string; projectId: string; batchId: string;
    source: { label: string; url: string; time: string } }[];
  controls?: WorkspaceControl[];
  drafts?: { title: string; items: { key: string; text: string }[] };
};

const csvFields = ["group", "value", "subtract", "target", "filter", "equals", "bucket", "currencyUnit"] as const;
type CsvSelection = Record<typeof csvFields[number], string>;
const csvLabels = {
  filter: "筛选列", equals: "等于", group: "按列分组", value: "汇总数值列", subtract: "逐行减去", target: "对照列", bucket: "时间窗口", currencyUnit: "显示金额单位",
} as const;

function CsvResultRecords({ snapshot, selected, onInspect, onAction }: {
  snapshot: StructuredSnapshot;
  selected?: string | null;
  onInspect: (key: string) => void;
  onAction: StructuredAction;
}) {
  const [first, ...rest] = snapshot.columns;
  if (!first) return null;
  const metric = rest.find(col => col.key === "value")
    ?? rest[tableSummaryColumn(rest, snapshot.rows.map(row =>
      rest.map(col => String(row.values[col.key] ?? "—"))), 0)];
  return <section className="structured-csv-records compact-table-records" aria-label="分析结果">
    {metric && <div className="compact-table-controls structured-csv-record-heading">
      <span>{first.label}</span><p className="compact-table-metric-heading">{metric.label}</p>
    </div>}
    <ol>{snapshot.rows.map(row => {
      const value = (key: string) => String(row.values[key] ?? "—");
      const locator = row.evidence[0]?.locator;
      return <li key={row.key}>
        <CompactTableRecord selected={selected === row.key}
          title={`${locator ? locator + " · " : ""}${first.label}：${value(first.key)}`}
          metric={metric && {label:metric.label, value:value(metric.key)}}
          fields={rest.map(column => ({label:column.label, value:value(column.key)}))}>
          <Button variant="quiet" aria-pressed={selected === row.key} disabled={!row.evidence.length}
            onClick={() => onInspect(row.key)}>核对</Button>
          {snapshot.controls?.filter(entry => entry.rowKey === row.key).map((entry, i) =>
            <Button key={i} variant="quiet" onClick={() => onAction(entry.id, entry.payload)}>{entry.label}</Button>)}
        </CompactTableRecord>
      </li>;
    })}</ol>
  </section>;
}

function CsvControls({ snapshot, action }: { snapshot: StructuredSnapshot; action: StructuredAction }) {
  const columns = snapshot.state?.csv?.columns ?? [];
  const settings = Object.fromEntries(csvFields.map(key => [key, snapshot.selection?.[key] ?? ""])) as CsvSelection;
  const [edit, setEdit] = useState<{ version: number; fields: CsvSelection }>();
  const fields = edit?.version === snapshot.version ? edit.fields : settings;
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const busy = pending || snapshot.status === "loading";
  const unchanged = csvFields.every(key => fields[key] === settings[key]);
  const isCurrency = (name: string) => /[(（](万元|元)[)）]$/u.test(name);
  const eligible = (value: CsvSelection) => Boolean(value.value) && [value.value, value.subtract, value.target].filter(Boolean).every(isCurrency);
  function change(key: keyof CsvSelection, value: string) {
    const next = { ...fields, [key]: value };
    if (key === "value" && !value) Object.assign(next, { group: "", subtract: "", target: "", bucket: "" });
    if (key === "filter" && value !== fields.filter) next.equals = "";
    if (key === "group" && !value) next.bucket = "";
    if (key === "bucket" && value) Object.assign(next, { subtract: "", target: "" });
    if (!eligible(next)) next.currencyUnit = "";
    setEdit({ version: snapshot.version, fields: next });
  }
  function select(key: Exclude<keyof CsvSelection, "equals" | "bucket" | "currencyUnit">, hint: string, disabled = false) {
    return <label><span>{csvLabels[key]}</span>
      <Select value={fields[key]} onChange={e => change(key, e.target.value)} disabled={disabled}>
        <option value="">{hint}</option>
        {columns.map(name => <option key={name} value={name}>{name}</option>)}
      </Select>
    </label>;
  }
  return <Disclosure className="structured-csv-controls" label={<>筛选与汇总</>}>
    <form onSubmit={async event => {
      event.preventDefault();
      if (submitting.current || busy || columns.length === 0 || unchanged) return;
      submitting.current = true;
      setPending(true);
      try {
        await action("csv_view", fields);
      } finally {
        submitting.current = false;
        setPending(false);
      }
    }}>
      <fieldset disabled={busy || columns.length === 0}>
        <legend className="sr-only">筛选与汇总设置</legend>
        {select("filter", "全部记录")}
        <label><span>{csvLabels.equals}</span><Input value={fields.equals} maxLength={180}
          placeholder="留空匹配空白" disabled={!fields.filter} onChange={e => change("equals", e.target.value)} /></label>
        {select("value", "查看原始行")}
        {select("group", "不分组", !fields.value)}
        <label><span>{csvLabels.bucket}</span><Select aria-label={csvLabels.bucket} value={fields.bucket} disabled={!fields.group || !fields.value}
          onChange={event => change("bucket", event.target.value)}>
          <option value="">按列值分组</option>
          {[5, 10, 15, 30, 60].map(minutes => <option key={minutes} value={minutes}>{minutes} 分钟 · UTC 均值</option>)}
        </Select></label>
        {select("subtract", "不减", !fields.value || !!fields.bucket)}
        {select("target", "不对照", !fields.value || !!fields.bucket)}
        {eligible(fields) && <label><span>{csvLabels.currencyUnit}</span>
          <Select aria-label={csvLabels.currencyUnit} value={fields.currencyUnit}
            onChange={event => change("currencyUnit", event.target.value)}>
            <option value="">以汇总列为准</option><option value="元">元</option><option value="万元">万元</option>
          </Select>
        </label>}
      </fieldset>
      <div><Button type="submit" disabled={busy || columns.length === 0 || unchanged}>应用</Button>
        {!unchanged && <Button type="button" variant="quiet" disabled={busy} onClick={() => setEdit(undefined)}>放弃未应用修改</Button>}
        {busy && <small role="status">正在计算…</small>}
      </div>
    </form>
  </Disclosure>;
}

type WorkspaceControl = { id: string; label: string; payload: Record<string, string>; rowKey?: string };
export type StructuredAction = (action: string, payload: Record<string, string>) => void | Promise<void>;

type OpenEvidence = (entry: EvidenceLocation) => void;

export function EvidenceDetails({ snapshot, rowKey, onOpen }: {
  snapshot: StructuredSnapshot; rowKey?: string; onOpen: OpenEvidence;
}) {
  const selected = rowKey ? snapshot.rows.find(row => row.key === rowKey) : undefined;
  const occurrences = selected ? selected.evidence
    : rowKey ? []
    : [...(snapshot.evidence ?? []), ...snapshot.rows.flatMap(row => row.evidence), ...(snapshot.audit ?? [])];
  const items = new Map(occurrences.map(entry => [
    JSON.stringify([entry.label, entry.locator, entry.page, entry.resource?.id, entry.resource?.version, entry.excerpt]), entry,
  ] as const));
  return <section className="structured-evidence" aria-label="当前分析依据" data-task-version={snapshot.version}>
    <p>当前分析 · 第 {snapshot.version} 版</p>
    {items.size === 0 && <p>{rowKey && !selected ? "当前结果中没有这条记录，可改选一行或查看整份依据。" : "尚无可查看的依据。"}</p>}
    {Array.from(items, ([key, entry]) => <Disclosure key={key} label={<><strong>{entry.label}</strong><span>{entry.locator}{entry.sha256 && !entry.locator.includes(entry.sha256.slice(0, 8)) ? ` · ${entry.sha256.slice(0, 8)}` : ""}</span></>}>
      {entry.excerpt && <p>{entry.excerpt}</p>}
      {entry.resource && <Button variant="quiet" onClick={() => onOpen(entry)}>打开对应原件</Button>}
    </Disclosure>)}
  </section>;
}

function DownloadResult({ resource }: { resource: ResourceReference }) {
  const { url, error } = useResourceUrl(resource);
  return error ? <small role="status">暂时无法读取导出文件。</small> : url
    ? <a className="structured-export" href={url} download={resource.name}>下载分析与建议</a>
    : <small role="status">正在准备下载…</small>;
}

type Comparison = {
  previous: number; current: number; metric: string;
  oldExport: ResourceReference; newExport: ResourceReference;
  changes: { key: string; label: string; before: string | null; after: string | null; delta: string | null }[];
  unchanged: number;
};

function CsvRevisionComparison({ snapshot, onOpen }: { snapshot: StructuredSnapshot; onOpen: OpenEvidence }) {
  const [result, setResult] = useState<Comparison | null | undefined>();
  const [failure, setFailure] = useState(false);
  const [loading, setLoading] = useState(false);
  const hint = (value: string | null) => value === null ? "不在该版" : value;
  function load() {
    setFailure(false);
    setLoading(true);
    void call<{ comparison: Comparison | null }>("structured.compare", { id: snapshot.id, version: snapshot.version })
      .then(data => setResult(data.comparison)).catch(() => setFailure(true)).finally(() => setLoading(false));
  }
  return <Disclosure className="structured-intervention" onOpenChange={open => {
    if (open && result === undefined && !loading && !failure) load();
  }} label={<>查看版本差异</>}>
    {loading && <p role="status">正在比较同口径结果…</p>}
    {failure && <p role="status">暂时无法比较。 <Button variant="quiet" onClick={load}>重试</Button></p>}
    {result === null && <p role="status">暂没有可直接比较的同口径来源版本。</p>}
    {result && <section aria-label="版本差异">
      <p>第 {result.previous} 版 → 第 {result.current} 版 · {result.metric}</p>
      <p>{result.changes.length} 组变动 · {result.unchanged} 组不变</p>
      {result.changes.length > 0 && <ul>{result.changes.map(row => <li key={row.key}>
        {row.label}：{hint(row.before)} → {hint(row.after)}{row.delta != null && `（${row.delta}）`}
      </li>)}</ul>}
      {[[result.previous, result.oldExport], [result.current, result.newExport]].map(entry => {
        const [version, resource] = entry as [number, ResourceReference];
        return <Button key={version} variant="quiet" onClick={() => onOpen({ label: resource.name, locator: `第 ${version} 版`, resource })}>
          打开第 {version} 版依据
        </Button>;
      })}
    </section>}
  </Disclosure>;
}

export function StructuredWorkspace({ snapshot, inspect, evidenceVisible, evidenceRow, onOpen, action, response, arrangement = "flow" }: {
  snapshot: StructuredSnapshot; inspect: (key?: string) => void;
  response?: ReactNode;
  arrangement?: ResultArrangement;
  evidenceVisible: boolean; evidenceRow?: string; onOpen: OpenEvidence; action: StructuredAction;
}) {
  const heading = useId();
  const trackEvidenceSelection = snapshot.domain === "csv" || Boolean(snapshot.geography);
  const lastComplete = useRef<{ id: number; version: number; summary: string } | undefined>(undefined);
  useLayoutEffect(() => {
    if (snapshot.status === "complete" && snapshot.summary
        && (lastComplete.current?.id !== snapshot.id || lastComplete.current.version <= snapshot.version)) {
      lastComplete.current = { id: snapshot.id, version: snapshot.version, summary: snapshot.summary };
    }
  }, [snapshot.id, snapshot.version, snapshot.status, snapshot.summary]);
  const previous = snapshot.status === "loading" && lastComplete.current?.id === snapshot.id
    && lastComplete.current.version < snapshot.version ? lastComplete.current : undefined;
  const [revealDetail, setRevealDetail] = useState(0);
  const openRowEvidence = (key: string) => {
    // Choosing the same row can still be an explicit request to show its
    // evidence, without replacing the selected record or its expanded source.
    setRevealDetail(value => value + 1);
    inspect(key);
  };
  const locationMaterial = snapshot.geography?.points.some(point => point.rowKey === evidenceRow)
    ? snapshot.rows.find(row => row.key === evidenceRow)?.evidence.find(item => item.resource?.kind === "pdf")
    : undefined;
  return <section className="structured-workspace" data-show-source={evidenceVisible || undefined} aria-labelledby={heading}>
    <header>
      <div><h2 id={heading}>{snapshot.title}</h2><p>第 {snapshot.version} 版</p></div>
      <Button variant="quiet" aria-pressed={evidenceVisible} onClick={() => inspect()}>{evidenceVisible ? "收起原始依据" : "查看原始依据"}</Button>
    </header>
    <ContentComparison detailVisible={evidenceVisible} detailLabel="分析依据" selection={evidenceRow} revealDetail={revealDetail}
      detail={<EvidenceDetails snapshot={snapshot} rowKey={evidenceRow} onOpen={onOpen} />}>
    {snapshot.summary && snapshot.status !== "loading" && <p className="structured-summary">{snapshot.summary}</p>}
    {response}
    {!!snapshot.batchReminders?.length && <aside className="structured-batch-reminders" aria-label="相关提醒">
      <h3>相关提醒</h3>
      <ul>
        {snapshot.batchReminders.map(({ id, title, projectId, batchId, source }) => <li key={id}>
          <WebLink href={source.url}>{title}</WebLink>
          <small>{projectId} / {batchId} · {source.label} · <time dateTime={source.time}>
            {new Date(source.time).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
          </time></small>
        </li>)}
      </ul>
    </aside>}
    {snapshot.status !== "complete" && <p role="status" className="structured-status">
      {snapshot.status === "loading" ? snapshot.summary || "正在核对材料…" : snapshot.status === "partial" ? "部分材料暂不可用。" : "本次分析未完成。"}
    </p>}
    {previous && <section className="structured-previous" aria-label="上一次完成的结果">
      <h3>上次结果 · 第 {previous.version} 版</h3>
      <p>{previous.summary}</p>
    </section>}
    {snapshot.spatial && <SpatialEvidence spatial={snapshot.spatial} rows={snapshot.rows}
      onSelect={key => {
        inspect(key);
        if (snapshot.spatial?.selectAction) action(snapshot.spatial.selectAction, { key });
      }}
      onSelectRegion={snapshot.spatial.selectRegionAction ? key => {
        if (snapshot.spatial?.selectRegionAction) action(snapshot.spatial.selectRegionAction, { key });
      } : undefined}
      onRetryPlan={snapshot.spatial.retryAction ? () => {
        if (snapshot.spatial?.retryAction) action(snapshot.spatial.retryAction, {});
      } : undefined}
      onOpenPlan={() => {
        const plan = snapshot.spatial?.plan;
        if (plan) onOpen({ label: plan.name, locator: "图纸原件", resource: plan, page: 1 });
      }} />}
    {snapshot.notices && snapshot.notices.length > 0 && <aside className="structured-intervention" aria-label="待处理的变更">
      <h3>待处理的变更</h3>
      <ul>{snapshot.notices.map(({key, text, note, action: entry}) => <li key={key}>
        <span><span>{text}</span>{note && <small> · {note}</small>}</span>
        {entry && <Button variant="quiet" onClick={() => action(entry.id, entry.payload)}>{entry.label}</Button>}
      </li>)}</ul>
    </aside>}
    {snapshot.controls?.filter(entry => !entry.rowKey).map((entry, i) =>
      <Button key={i} variant="quiet" onClick={() => action(entry.id, entry.payload)}>{entry.label}</Button>)}
    {snapshot.domain === "csv" && <CsvControls key={snapshot.id} snapshot={snapshot} action={action} />}
    {snapshot.geography && <CsvLocationMap key={`${snapshot.id}:${snapshot.version}`} value={snapshot.geography}
      selected={evidenceRow} onSelect={inspect} />}
    {locationMaterial && <Button variant="quiet" onClick={() => onOpen(locationMaterial)}>
      打开关联材料：{locationMaterial.label}
    </Button>}
    <ResultBlocks arrangement={arrangement} blocks={[
      ...(snapshot.visual ? [{key:"visual", content: (<Suspense fallback={<p role="status">正在载入图表…</p>}>
      <ReadOnlyPanel part={snapshot.visual} side onSelect={({path, itemIndex}) => {
        const match = snapshot.visualEvidence?.find(entry => entry.path === path && entry.index === itemIndex);
        if (match) inspect(match.rowKey);
      }} />
    </Suspense>)}] : []),
      ...(snapshot.rows.length > 0 ? [{key:"table", content: (<div className={snapshot.domain === "csv" ? "structured-csv-results" : undefined}
      data-column-density={snapshot.domain === "csv"
        ? snapshot.columns.length > 5 ? "wide" : snapshot.columns.length > 3 ? "medium" : "standard"
        : undefined}>
      {snapshot.domain === "csv" && <CsvResultRecords snapshot={snapshot} selected={evidenceRow} onInspect={openRowEvidence} onAction={action} />}
      {!(snapshot.domain === "csv" && snapshot.columns.length > 5) && <div className="structured-table-scroll" tabIndex={0} role="region" aria-label="分析结果滚动区">
      <Table aria-label="分析结果">
        <TableHeader><TableRow>{snapshot.columns.map(column => <TableHead key={column.key}>{column.label}</TableHead>)}<TableHead>原始依据</TableHead></TableRow></TableHeader>
        <TableBody>{snapshot.rows.map(row => <TableRow key={row.key} data-selected={trackEvidenceSelection && evidenceRow === row.key || undefined}>
          {snapshot.columns.map((column, i) => i === 0
            ? <TableHead key={column.key} scope="row">{row.values[column.key] ?? "—"}</TableHead>
            : <TableCell key={column.key}>{row.values[column.key] ?? "—"}</TableCell>)}
          <TableCell><Button variant="quiet" aria-pressed={trackEvidenceSelection ? evidenceRow === row.key : undefined} disabled={row.evidence.length === 0} onClick={() => openRowEvidence(row.key)}>核对</Button>
              {snapshot.controls?.filter(entry => entry.rowKey === row.key).map((entry, i) =>
                <Button key={i} variant="quiet" onClick={() => action(entry.id, entry.payload)}>{entry.label}</Button>)}
            </TableCell>
        </TableRow>)}</TableBody>
      </Table>
      </div>}
    </div>)}] : []),
    ]} />
    {snapshot.domain === "csv" && snapshot.version > 1 && snapshot.status === "complete" && snapshot.selection?.group &&
      <CsvRevisionComparison key={`${snapshot.id}:${snapshot.version}`} snapshot={snapshot} onOpen={onOpen} />}
    {snapshot.drafts && snapshot.drafts.items.length > 0 && <Disclosure className="structured-intervention" label={<>{snapshot.drafts.title}</>}>
      <ul>{snapshot.drafts.items.map(draft => <li key={draft.key}>{draft.text}</li>)}</ul>
    </Disclosure>}
    {snapshot.export && (snapshot.status === "complete" || snapshot.status === "partial") && <DownloadResult resource={snapshot.export} />}
    </ContentComparison>
  </section>;
}
