import { ListChecks } from "lucide-react";
import type { SurfaceBodyProps } from "./SurfaceHost";

/** 任务总览：进度与状态来自核心的权威记录，模型不填写这些数字。 */
export function TasksSurface({ surface }: SurfaceBodyProps) {
  const items = (surface.payload.items ?? []) as {
    label?: string;
    state?: string;
    calls?: number;
    budget?: number;
  }[];
  return (
    <section className="surface-tasks" aria-label="当前任务">
      <h4>
        <ListChecks size={16} aria-hidden="true" />
        当前任务
      </h4>
      {items.length === 0 ? (
        <p>当前没有进行中的任务。</p>
      ) : (
        <ul>
          {items.map((item, index) => (
            <li key={index}>
              <span>{item.label}</span>
              <small>
                {item.state}
                {item.budget ? ` · ${item.calls} / ${item.budget} 次调用` : ""}
              </small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
