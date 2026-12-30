import type { PanelFocus } from "../contracts/panel";
import type { PeriodView } from "../panel/sharedPeriod";
import { useMemo, useRef, useState } from "react";
import { useAttachments } from "./useAttachments";
import { useComposerDraft } from "./useComposerDraft";
import type { PresentationWait } from "./figureCommand";

export function useMessageComposer() {
  const latestSubmission = useRef(0);
  const [inFlight, setInFlight] = useState(0);
  const [presentationWait, setPresentationWait] = useState<PresentationWait>();
  const sendingQuestion = inFlight > 0;
  const [focus, setFocus] = useState<string | null>(null);
  const [panelFocus, setPanelFocus] = useState<PanelFocus | null>(null);
  const panelFocusRevision = useRef(0);
  const preparePanelAction = useRef<(next: PanelFocus) => boolean>(()=>false);
  const panelFocusPublisher = useMemo(() => ({
    publish: setPanelFocus,
    revision: () => panelFocusRevision.current,
    prepare: (next: PanelFocus) => preparePanelAction.current(next),
  }), []);
  function clearPanelFocus() {
    panelFocusRevision.current++;
    setPanelFocus(null);
  }
  const composer = useComposerDraft();
  const [notice, setNotice] = useState("");
  const attachments = useAttachments(setNotice);
  const [periodViews, setPeriodViews] = useState<ReadonlyMap<number, PeriodView>>(new Map());
  function setReplyPeriod(id: number, view: PeriodView) {
    setPeriodViews(previous => new Map(previous).set(id, view));
  }
  const editor = useRef<HTMLTextAreaElement>(null);

  return {
    composer, attachments, editor, notice, setNotice, focus, setFocus,
    panelFocus, setPanelFocus, panelFocusPublisher, preparePanelAction, panelFocusRevision, clearPanelFocus,
    periodViews, setReplyPeriod, latestSubmission, inFlight, setInFlight, sendingQuestion,
    presentationWait, setPresentationWait,
  };
}

export type MessageComposer = ReturnType<typeof useMessageComposer>;
