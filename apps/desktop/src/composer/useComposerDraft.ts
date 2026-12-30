import { matchingResearch, readResearchDraft, researchDraft, saveResearchDraft } from "../discoveryDraft";
import { useEffect, useMemo, useRef, useState } from "react";
import { composerLimits } from "virtual:yunyi-protocol";

const encoder = new TextEncoder();
const draftKey = "yunyi:composer-draft";
export function useComposerDraft() {
  const [input, setInput] = useState(() => {
    try { return sessionStorage.getItem(draftKey) ?? ""; }
    catch { return ""; }
  });
  const discoveryDraft = useRef<ReturnType<typeof researchDraft>>(null);
  const recoveredResearch = useRef(false);
  if (!recoveredResearch.current) {
    recoveredResearch.current = true;
    try { discoveryDraft.current = readResearchDraft(sessionStorage, input); } catch { /* unavailable */ }
  }
  const inputTooLarge = useMemo(() => input.length > composerLimits.inputBytes / 3
    && encoder.encode(input).byteLength > composerLimits.inputBytes, [input]);
  const [draftNotSaved, setDraftNotSaved] = useState(false);
  useEffect(() => {
    discoveryDraft.current = matchingResearch(discoveryDraft.current, input);
    try {
      saveResearchDraft(sessionStorage, discoveryDraft.current);
      if (input) sessionStorage.setItem(draftKey, input);
      else sessionStorage.removeItem(draftKey);
      setDraftNotSaved(false);
    } catch {
      // Avoid restoring a previous shorter version as if it were the whole draft.
      try { sessionStorage.removeItem(draftKey); saveResearchDraft(sessionStorage, null); } catch { /* storage unavailable */ }
      setDraftNotSaved(Boolean(input));
    }
  }, [input]);
  return { input, setInput, discoveryDraft, inputTooLarge, draftNotSaved };
}
