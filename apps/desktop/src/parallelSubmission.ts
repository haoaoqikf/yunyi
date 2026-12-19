export type SubmissionState = "checking" | "registered" | "missing";
export interface ParallelChild {
  key: string;
  text: string;
  workScene?: number;
  state: SubmissionState;
  question?: number;
}
export interface SubmissionReceipt {
  state: "registered" | "pending" | "missing";
  id?: number;
}
const key = "yunyi:parallel-submission";

export function readParallelChildren(): ParallelChild[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is ParallelChild => Boolean(item) && typeof item.key === "string"
      && typeof item.text === "string" && ["checking", "registered", "missing"].includes(item.state))
      .slice(0, 3);
  } catch { return []; }
}

export function saveParallelChildren(children: ParallelChild[]) {
  if (children.length) sessionStorage.setItem(key, JSON.stringify(children));
  else sessionStorage.removeItem(key);
}
