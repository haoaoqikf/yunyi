import { call, type Activity } from "./client";

export function AgentPanel({
  activity,
  run,
}: {
  activity: Activity[];
  run: (fn: () => Promise<unknown>) => void;
}) {
  if (!activity.length) return null;

  return (
    <section className="agent-panel" aria-label="本地执行">
      <details className="agent-activity" open>
        <summary>执行过程</summary>
        <ol>
          {activity.map((step) => (
            <li key={`${step.run}-${step.seq}`}>
              <span>{step.title}</span> · {step.state}
            </li>
          ))}
        </ol>
        <button
          onClick={() => run(() => call("agent.cancel", { run: activity[0].run }))}
        >
          取消执行
        </button>
      </details>
    </section>
  );
}
