import type { DiscoveryItem } from "./contracts/conversation";

type ResearchDraft = { id: string; draft: string; url?: string };
const key = "yunyi:discovery-draft";

export function researchDraft(item: DiscoveryItem): ResearchDraft | null {
  return item.kind === "change" ? { id: item.id, draft: item.draft, url: item.source?.url } : null;
}

// Keep the explicit choice bound to an editable draft, not to a later unrelated question.
export function matchingResearch(draft: ResearchDraft | null, text: string): ResearchDraft | null {
  return draft && text.trim() && (text.trim() === draft.draft.trim() ||
    Boolean(draft.url && text.includes(draft.url))) ? draft : null;
}

export function readResearchDraft(storage: Storage, text: string): ResearchDraft | null {
  try {
    const value = JSON.parse(storage.getItem(key) ?? "null");
    if (value && typeof value.id === "string" && /^change:[a-f0-9]{24}$/.test(value.id) && typeof value.draft === "string" &&
      (value.url === undefined || typeof value.url === "string")) return matchingResearch(value, text);
  } catch { /* no recoverable draft */ }
  return null;
}

export function saveResearchDraft(storage: Storage, draft: ResearchDraft | null) {
  if (draft) storage.setItem(key, JSON.stringify(draft));
  else storage.removeItem(key);
}
