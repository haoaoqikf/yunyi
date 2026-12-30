import type { ResourceReference } from "./contracts/resource";
import { resourceKey } from "./resource";

export interface ResourceViewState {
  time?: number;
  scroll?: number;
  page?: number;
  pdfPosition?: {page: number; top: number; left: number};
  zoom?: number;
  webParams?: WebParams;
  sheet?: number;
  months?: number;
}

type WebParams = Record<string, string | number | boolean>;
type WebParamsListener = (params: WebParams, origin: Window) => void;
const webListeners = new Map<string, Set<WebParamsListener>>();
const webParamsCache = new Map<string, WebParams>();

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

export function readWebParams(ref: ResourceReference) {
  return webParamsCache.get(resourceKey(ref)) ?? cleanWebParams(readViewState(ref).webParams);
}

/** 局部广播只在同一资源版本的预览之间传递显式声明的标量参数。 */
export function subscribeWebParams(ref: ResourceReference, receive: WebParamsListener) {
  const id = resourceKey(ref);
  const listeners = webListeners.get(id) ?? new Set<WebParamsListener>();
  listeners.add(receive);
  webListeners.set(id, listeners);
  return () => {
    listeners.delete(receive);
    if (!listeners.size) webListeners.delete(id);
  };
}

export function publishWebParams(ref: ResourceReference, value: unknown, origin: Window) {
  const next = cleanWebParams(value);
  const previous = readWebParams(ref);
  const keys = Object.keys(next);
  if (keys.length === Object.keys(previous).length && keys.every((name) => next[name] === previous[name])) return;
  const id = resourceKey(ref);
  webParamsCache.delete(id);
  webParamsCache.set(id, next);
  if (webParamsCache.size > 64) webParamsCache.delete(webParamsCache.keys().next().value!);
  saveViewState(ref, { webParams: next });
  for (const receive of webListeners.get(id) ?? []) receive(next, origin);
}

type PdfPageListener = (page: number) => void;
const pdfPageListeners = new Map<string, Set<PdfPageListener>>();

export function subscribePdfPage(ref: ResourceReference, receive: PdfPageListener) {
  const id = resourceKey(ref);
  const listeners = pdfPageListeners.get(id) ?? new Set<PdfPageListener>();
  listeners.add(receive);
  pdfPageListeners.set(id, listeners);
  return () => {
    listeners.delete(receive);
    if (!listeners.size) pdfPageListeners.delete(id);
  };
}

export function jumpToPdfPage(ref: ResourceReference, page: number) {
  if (ref.kind !== "pdf" || !Number.isSafeInteger(page) || page < 1 || page > 10000) return;
  saveViewState(ref, { page });
  for (const receive of pdfPageListeners.get(resourceKey(ref)) ?? []) receive(page);
}

type TextJump = { paragraph: number; ticket: number };
const textTargets = new Map<string, TextJump>();
const textListeners = new Map<string, Set<(target: TextJump) => void>>();
let textJumpTicket = 0;

// A citation is an explicit one-shot jump, not part of the persisted reading position.
export function jumpToTextParagraph(ref: ResourceReference, paragraph: number) {
  if (ref.kind !== "document" || !/\.txt$/i.test(ref.name) || !Number.isSafeInteger(paragraph) || paragraph < 1 || paragraph > 9999) return;
  const id = resourceKey(ref);
  const jump = { paragraph, ticket: ++textJumpTicket };
  const listeners = textListeners.get(id);
  if (listeners?.size) {
    for (const receive of listeners) receive(jump);
  } else {
    textTargets.delete(id);
    textTargets.set(id, jump);
    if (textTargets.size > 32) textTargets.delete(textTargets.keys().next().value!);
  }
}

export function subscribeTextParagraph(ref: ResourceReference, receive: (target: TextJump) => void) {
  const id = resourceKey(ref);
  const listeners = textListeners.get(id) ?? new Set<(target: TextJump) => void>();
  listeners.add(receive);
  textListeners.set(id, listeners);
  const pending = textTargets.get(id);
  if (pending) {
    textTargets.delete(id);
    receive(pending);
  }
  return () => {
    listeners.delete(receive);
    if (!listeners.size) textListeners.delete(id);
  };
}
