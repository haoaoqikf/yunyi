import type { Panel } from "./panel";
import type { ResourceReference } from "./resource";

export type Country = "CHN" | "JPN" | "KOR";
export type Metric = "gdp" | "gni";
export interface WorkbenchSnapshot {
  id: number;
  version: number;
  objective: string;
  metric: Metric;
  countries: Country[];
  start: number;
  end: number;
  phase: "loading" | "complete" | "partial" | "failed" | "stopped" | "interrupted";
  series: Partial<Record<Country, [number, number][]>>;
  failures: Country[];
}
export type WorkbenchPatch = Partial<Pick<WorkbenchSnapshot, "metric" | "countries" | "start" | "end">>
  & { action?: "set" | "refresh" | "stop" };
export type WorkbenchUpdate = (patch: WorkbenchPatch) => Promise<void>;

type MapRow = { rowKey: string; label: string };
export type CsvGeography = {
  points: (MapRow & { latitude: number; longitude: number })[];
  unlocated: (MapRow & { reason: "missing" | "invalid" })[];
};

type Region = { id: string; label: string; x: number; y: number; width: number; height: number };
export type SpatialEvidenceProjection = {
  plan: ResourceReference;
  planVersion: string;
  planSha: string;
  regions: Region[];
  title?: string;
  planError?: string;
  labelField: string;
  statusField?: string;
  selectedKey?: string | null;
  selectedRegion?: string | null;
};

type WorkspaceControl = { id: string; label: string; payload: Record<string, string>; rowKey?: string };
export type StructuredAction = (action: string, payload: Record<string, string>) => void | Promise<void>;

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

export const csvFields = ["group", "value", "subtract", "target", "filter", "equals", "bucket", "currencyUnit"] as const;
export type CsvSelection = Record<typeof csvFields[number], string>;
