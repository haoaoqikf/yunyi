import { useState } from "react";
import { call, type Activity, type Approval } from "./client";

export function AgentPanel({
  approvals,
  activity,
  run,
}: {
  approvals: Approval[];
  activity: Activity[];
  run: (fn: () => Promise<unknown>) => void;
}) {
  const [deciding, setDeciding] = useState("");

  if (!approvals.length && !activity.length) return null;

  function decide(approval: Approval, allow: boolean) {
    setDeciding(approval.id);
    run(async () => {
      try {
        await call("agent.approve", {
          run: approval.run,
          approval: approval.tool_call_id,
          allow,
        });
      } finally {
        setDeciding("");
      }
    });
  }

  return (
    <section className="agent-panel" aria-label="本地执行">
      {approvals.length > 0 && (
        <div className="agent-approvals">
          <h2>需要确认的操作</h2>
          {approvals.map((approval) => (
            <div className="agent-approval" key={approval.id}>
              <strong>{approval.tool_name}</strong>
              <p>{approval.target || approval.args || "本地操作"}</p>
              <button
                disabled={deciding === approval.id}
                onClick={() => decide(approval, true)}
              >
                允许一次
              </button>
              <button
                disabled={deciding === approval.id}
                onClick={() => decide(approval, false)}
              >
                拒绝
              </button>
            </div>
          ))}
        </div>
      )}
      {activity.length > 0 && (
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
      )}
    </section>
  );
}
