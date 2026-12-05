import { Card } from "./design-system/components/Card";
import { Icon } from "./design-system/icons/Icon";
import type { SurfaceBodyProps } from "./SurfaceHost";

/** 任务总览：进度与状态来自核心的权威记录，模型不填写这些数字。 */
export function TasksSurface({ surface }: SurfaceBodyProps) {
  const items = (surface.payload.items ?? []) as {
    label?: string;
    state?: string;
    calls?: number;
  }[];
  return (
    <Card className="surface-tasks" aria-label="当前任务">
      <h4 className="ds-surface-title">
        <Icon name="tasks" />
        当前任务
      </h4>
      {items.length === 0 ? (
        <p>当前没有进行中的任务。</p>
      ) : (
        <ul className="ds-row-list">
          {items.map((item, index) => (
            <li key={index}>
              <span>{item.label}</span>
              <small className="ds-row-meta">
                {item.state}
                {item.calls ? ` · ${item.calls} 次调用` : ""}
              </small>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
