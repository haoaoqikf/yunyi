import type { ResourceReference } from "./client";
import { resourceKey } from "./resource";

export interface ResourceViewState {
  time?: number;
  scroll?: number;
  page?: number;
  zoom?: number;
  webParams?: Record<string, string | number | boolean>;
}

const key = (ref: ResourceReference) => "yunyi:resource:" + resourceKey(ref);

export function readViewState(ref: ResourceReference): ResourceViewState {
  try {
    const value = JSON.parse(localStorage.getItem(key(ref)) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export function saveViewState(ref: ResourceReference, patch: ResourceViewState) {
  try {
    const next = { ...readViewState(ref), ...patch };
    localStorage.setItem(key(ref), JSON.stringify(next));
  } catch {
    // 本地存储不可用时只丢失查看位置，不影响资源本身。
  }
}

const SENSITIVE = /pass|secret|token|credential|auth|key/i;

/** 只接受网页显式提交的少量标量参数，凭据类字段不进入查看状态。 */
export function cleanWebParams(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, string | number | boolean> = {};
  for (const [name, item] of Object.entries(value as Record<string, unknown>).slice(0, 32)) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(name) || SENSITIVE.test(name)) continue;
    if (typeof item === "string" && item.length <= 200) result[name] = item;
    else if (typeof item === "number" && Number.isFinite(item)) result[name] = item;
    else if (typeof item === "boolean") result[name] = item;
  }
  return result;
}
