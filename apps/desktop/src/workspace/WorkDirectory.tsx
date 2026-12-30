import type { AcpExecutor } from "../contracts/provider";
import type { Task } from "../contracts/conversation";
import { AcpButtons, executorLabel, useAcpStatus } from "../AcpTaskControls";
import { useState } from "react";
import { call } from "../client";
import { Button } from "../design-system/components/Button";

export function WorkDirectory({
  task,
  run,
}: {
  task: Task;
  run: (fn: () => Promise<unknown>) => void;
}) {
  const [dir, setDir] = useState(task.directory);
  const [override, setOverride] = useState<AcpExecutor | "">("");
  const controller = useAcpStatus(task.state !== "完成" && task.state !== "执行中");
  const {status,pending,notice,act} = controller;
  const executor = override || task.executor || "";
  const agent = status?.agents.find(row=>row.id === executor);
  const canStart = agent && agent.state !== "missing" && agent.state !== "login_required" && !pending;
  if (task.state === "完成") return null;
  return (
    <div className="task" id={`delegation-${task.id}`} tabIndex={-1}>
      <strong>{task.goal}</strong> · {task.state}{executor && <> · {executorLabel(executor)}</>}
      {task.state === "执行中" ? (
        <Button variant="bare" onClick={() => run(() => call("task.cancel", { id: task.id }))}>
          取消委托
        </Button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (executor && canStart) run(() => call("task.confirm", { id: task.id, directory: dir, executor }));
          }}
        >
          <label>
            本次执行器
            <select value={executor} onChange={e=>setOverride(e.target.value as AcpExecutor | "")} disabled={Boolean(pending)}>
              <option value="" disabled>选择执行器</option>
              <option value="claude">Claude Code</option>
              <option value="codex">Codex</option>
            </select>
          </label>
          {executor && <>
            <AcpButtons controller={controller} executor={executor} />
            {status && status.default !== executor && <Button type="button" variant="quiet" disabled={Boolean(pending)}
              onClick={()=>void act("acp.default",executor)}>设为默认执行器</Button>}
          </>}
          {(notice || pending) && <p role="status">{pending ?? notice}</p>}
          <label>
            工作目录
            <input
              required
              value={dir}
              onChange={(e) => setDir(e.target.value)}
            />
          </label>
          <Button variant="bare" disabled={!canStart}>确认目录并执行</Button>
        </form>
      )}
    </div>
  );
}
