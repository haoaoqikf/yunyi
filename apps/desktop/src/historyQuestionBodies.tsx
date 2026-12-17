import { useRef, useState } from "react";
import { call } from "./client";
import { Button } from "./design-system/components/Button";

type BodyState = { body?: string; pending?: boolean; failed?: boolean };

export function useHistoryQuestionBodies() {
  const inflight = useRef(new Set<number>());
  const [bodies, setBodies] = useState(new Map<number, BodyState>());
  function save(id: number, value: BodyState) {
    setBodies(previous => {
      const next = new Map(previous);
      next.delete(id);
      next.set(id, value);
      // Prompt bodies are immutable, but keep only a few open excerpts in memory.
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
      const { questionBody } = await call<{ questionBody: { id: number; body: string } }>("history.question_body", { id });
      if (questionBody.id !== id) throw Error("历史提问不匹配");
      save(id, { body: questionBody.body });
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
  return <>
    <p className="body history-question">{text}…</p>
    <Button variant="quiet" type="button" disabled={state?.pending}
      onClick={() => void load(id)}>{state?.pending ? "正在读取原文…" : "查看完整提问"}</Button>
    {state?.failed && <p role="status">暂时无法读取完整提问，请重试。</p>}
  </>;
}
