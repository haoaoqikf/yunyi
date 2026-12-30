export interface BackgroundRun {
  id: string;
  state: string;
  started: string;
  finished: string | null;
  diagnostic?: string | null;
  stage?: string | null;
  error_code?: string | null;
  delivery_state?: string | null;
  result?: string | null;
}
export interface BackgroundRepair {
  id: string;
  run: string;
  state: string;
  diagnostic?: string | null;
  error_code?: string;
  adapter?: string | null;
  attempts: number;
  applied_revision?: number | null;
  created?: string;
  finished?: string | null;
}
export interface BackgroundTask {
  id: string;
  name: string;
  source: number | null;
  due: string | null;
  last_missed?: string | null;
  state: string;
  revision: number;
  blocked: boolean;
  first_sample?: { state: string; reason: string | null } | null;
  error?: string | null;
  result_contract?: string;
  output_adapter?: string | null;
  repair?: BackgroundRepair | null;
  last_run?: Pick<BackgroundRun, "id" | "state" | "started" | "finished" | "diagnostic" | "stage" | "error_code" | "delivery_state">;
  schedule: { kind: "interval"; seconds: number } | { kind: "daily"; time: string; zone: string } |
    { kind: "once"; at: string };
  delivery: "silent" | "conversation" | "notification";
}
export interface BackgroundDetail extends BackgroundTask {
  runs: BackgroundRun[];
  repairs?: BackgroundRepair[];
  observations: {
    id: string; source: string; subject: string; time: string; disposition: string;
    facts: Record<string, string | number | boolean | null>;
    message: number | null;
  }[];
}
