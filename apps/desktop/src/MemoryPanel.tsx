import { useState } from "react";
import { call, type Memory } from "./client";

export function MemoryPanel({
  memories,
  item,
  run,
  locate,
}: {
  memories: Memory[];
  item: string | null;
  run: (fn: () => Promise<unknown>) => void;
  locate: (id: number) => void;
}) {
  const [rule, setRule] = useState("");
  const [id, setId] = useState<number | null>(null);
  return (
    <section>
      <h2>记忆</h2>
      {memories.map((m) => (
        <article key={m.id}>
          <strong>{m.rule}</strong>
          <p>
            {m.item || "全局"} · {m.enabled ? "启用" : "停用"} · {m.updated} UTC
          </p>
          <button onClick={() => locate(m.source)}>查看来源</button>
          <button
            onClick={() => {
              setRule(m.rule);
              setId(m.id);
            }}
          >
            纠正
          </button>
          <button
            onClick={() =>
              run(() =>
                call("memory.save", {
                  id: m.id,
                  rule: m.rule,
                  enabled: !m.enabled,
                }),
              )
            }
          >
            {m.enabled ? "停用" : "启用"}
          </button>
        </article>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await call("memory.save", { id, item, rule });
            setId(null);
            setRule("");
          });
        }}
      >
        <label>
          {id ? "纠正偏好" : "新增偏好"}
          <input
            required
            value={rule}
            maxLength={500}
            onChange={(e) => setRule(e.target.value)}
          />
        </label>
        <small>
          {id
            ? memories.find((m) => m.id === id)?.item || "全局"
            : item || "全局"}
        </small>
        <button>确认保存</button>
      </form>
    </section>
  );
}
