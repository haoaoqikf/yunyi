import { Activity } from "lucide-react";
import type { SurfaceBodyProps } from "./SurfaceHost";

const STATES: Record<string, string> = {
  执行中: "执行中",
  等待授权: "等待你的确认",
  完成: "已完成",
  已停止: "已停止",
  已取消: "已取消",
  失败: "执行失败",
};

/**
 * 执行进度视图：只显示可核对的事实。
 * 数值来自核心对执行记录的统计，模型不提供也不覆盖。
 */
export function RunSurface({ surface }: SurfaceBodyProps) {
  const payload = surface.payload as {
    state?: string;
    calls?: number;
    budget?: number;
    step?: string;
    workdir?: string;
  };
  const state = payload.state ?? "";
  return (
    <section
      className="surface-run"
      data-state={state}
      aria-label="执行进度"
    >
      <h4>
        <Activity size={16} aria-hidden="true" />
        {STATES[state] ?? state}
      </h4>
      <p>{payload.step ? `最近一步：${payload.step}` : "还没有工具调用"}</p>
      <p className="surface-state">
        {payload.calls ?? 0} / {payload.budget ?? 0} 次调用
        {payload.workdir && <small>{payload.workdir}</small>}
      </p>
    </section>
  );
}
