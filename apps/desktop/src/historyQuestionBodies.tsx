import { useLayoutEffect, useRef, useState } from "react";
import { call } from "./client";
import { Button } from "./design-system/components/Button";

type BodyState = { body?: string; pending?: boolean; failed?: boolean };

export function useHistoryQuestionBodies(kind: "question" | "answer" = "question") {
  const inflight = useRef(new Set<number>());
  const [bodies, setBodies] = useState(new Map<number, BodyState>());
  function save(id: number, value: BodyState) {
    setBodies(previous => {
      const next = new Map(previous);
      next.delete(id);
      next.set(id, value);
      // Keep only a few open excerpts in memory.
      for (const [key, state] of next) {
        if (next.size <= 4) break;
        if (!state.pending) next.delete(key);
      }
      return next;
    });
  }
  async function load(id: number) {
    if (inflight.current.has(id)) return;
    inflight.current.add(id);
    save(id, { pending: true });
    try {
      const response = await call<{ questionBody?: { id: number; body: string }; answerBody?: { id: number; body: string } }>(
        `history.${kind}_body`, { id });
      const result = kind === "question" ? response.questionBody : response.answerBody;
      if (!result || result.id !== id) throw Error("历史原文不匹配");
      save(id, { body: result.body });
    } catch {
      save(id, { failed: true });
    } finally {
      inflight.current.delete(id);
    }
  }
  return { bodies, load };
}

export function QuestionPreview({ text, id, state, load }: {
  text: string; id: number; state?: BodyState; load: (id: number) => Promise<void>;
}) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const restoreFocus = useRef(false);
  const body = state?.body;
  useLayoutEffect(() => {
    if (body === undefined || !restoreFocus.current) return;
    restoreFocus.current = false;
    if (document.activeElement === document.body) paragraph.current?.focus({preventScroll: true});
  }, [body]);
  return <>
    <p className="body history-question" ref={paragraph} tabIndex={-1}>{body ?? `${text}…`}</p>
    {body === undefined && <Button variant="quiet" type="button" aria-disabled={state?.pending}
      onClick={event => {
        if (state?.pending) return;
        restoreFocus.current = event.detail === 0;
        void load(id);
      }}>{state?.pending ? "正在读取原文…" : "查看完整提问"}</Button>}
    {state?.failed && <p role="status">暂时无法读取完整提问，请重试。</p>}
  </>;
}
