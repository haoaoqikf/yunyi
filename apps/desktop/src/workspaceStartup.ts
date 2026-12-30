import type { ResourceReference } from "./contracts/resource";
import type { TimelineData } from "./contracts/conversation";

const documentKey = "yunyi.primary-document";
const recentConversation = 24 * 60 * 60 * 1000;

type DocumentLocation = { id: string; version: number };
export function readPrimaryDocument(): DocumentLocation | null {
  try {
    const value = JSON.parse(localStorage.getItem(documentKey) ?? "null");
    return typeof value?.id === "string" && /^[\da-f-]{36}$/i.test(value.id)
      && Number.isSafeInteger(value.version) && value.version > 0 ? {id:value.id, version:value.version} : null;
  } catch { return null; }
}

export function rememberPrimaryDocument(resource?: ResourceReference) {
  try {
    if (resource && isReadingDocument(resource)) {
      localStorage.setItem(documentKey, JSON.stringify({id:resource.id, version:resource.version}));
    } else localStorage.removeItem(documentKey);
  } catch { /* Work does not depend on browser storage. */ }
}

function isReadingDocument(ref: ResourceReference) {
  return ref.kind === "pdf" || ref.kind === "document" || ref.kind === "code";
}

export function initialWorkspace(timeline: TimelineData, previousDocument: DocumentLocation | null, hasDraft: boolean, now = Date.now()) {
  const pending = (timeline.surfaces ?? []).filter(surface => surface.kind === "decision" &&
    surface.phase === "pending" && surface.actions.length > 0 && surface.message !== null).at(-1);
  const document = previousDocument && timeline.messages.flatMap(message => message.resources ?? [])
    .find(ref => ref.id === previousDocument.id && ref.version === previousDocument.version && isReadingDocument(ref));
  const lastQuestion = timeline.messages.slice().reverse().find(message => message.role === "用户");
  const created = lastQuestion?.created;
  const date = created ? Date.parse(created.includes("T") ? created : created.replace(" ", "T") + "Z") : NaN;
  const activeConversation = hasDraft || (date <= now + 60000 && now - date <= recentConversation);
  return { pending, document: document || undefined, activeConversation };
}

const executionKey = "yunyi.task-location";
type ExecutionLocation = { question:number; resume:boolean; selection?:number };

export function readExecutionLocation(): ExecutionLocation | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(executionKey) ?? "null");
    if (!Number.isSafeInteger(value?.question) || value.question <= 0 || typeof value.resume !== "boolean") return;
    const selection = Number.isSafeInteger(value.selection) && value.selection > 0 ? value.selection : undefined;
    return { question:value.question, resume:value.resume, selection };
  } catch { return undefined; }
}

export function rememberExecutionLocation(question?:number, resume = false, selection?:number) {
  try {
    const saved = readExecutionLocation();
    const id = question ?? saved?.question;
    if (!id) return;
    localStorage.setItem(executionKey, JSON.stringify({
      question:id, resume, selection:selection ?? (question === undefined ? saved?.selection : undefined),
    }));
  } catch { /* A remembered location is not the task's persistence. */ }
}

export function forgetExecutionLocation(question:number) {
  try {
    if (readExecutionLocation()?.question === question) localStorage.removeItem(executionKey);
  } catch { /* Ignore unavailable browser storage. */ }
}
