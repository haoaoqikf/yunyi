import type { ComponentType, ReactNode } from "react";
import { Button } from "./design-system/components/Button";
import { ApprovalSurface } from "./ApprovalSurface";
import { ConfigSurface } from "./ConfigSurface";
import { RunSurface } from "./RunSurface";
import { TasksSurface } from "./TasksSurface";
import { TableSurface } from "./TableSurface";
import { ChartSurface } from "./ChartSurface";
import { FileSurface } from "./FileSurface";
import { MemoryCandidateSurface } from "./MemoryCandidateSurface";
import { ExecutionTrustSurface } from "./ExecutionTrustSurface";
import { DecisionSurface } from "./DecisionSurface";
import type { Surface } from "./client";

/** 视图提交动作的唯一出口；动作标识来自核心投影，界面只负责转发。 */
export type Act = (
  action: string,
  extra?: Record<string, unknown>,
) => Promise<void>;

export interface SurfaceBodyProps {
  surface: Surface;
  act: Act;
  busy: boolean;
  pendingAction?: string;
  hideInlineRunStop?: boolean;
  children?: ReactNode;
}

/**
 * 类型到视图的登记表。新增类型要同时登记协议、核心模型与这里的视图；
 * 三者的对齐由一致性测试保证。
 */
export const SURFACE_VIEWS: Record<string, ComponentType<SurfaceBodyProps>> = {
  approval: ApprovalSurface,
  config: ConfigSurface,
  run: RunSurface,
  tasks: TasksSurface,
  table: TableSurface,
  chart: ChartSurface,
  file: FileSurface,
  memory_candidate: MemoryCandidateSurface,
  execution_trust: ExecutionTrustSurface,
  decision: DecisionSurface,
};

/**
 * 承载宿主：只决定实例放在哪里，内容与动作交给按类型登记的视图。
 * 视图不得读取承载空间，也不得自行判断能否操作。
 */
export function SurfaceHost(props: SurfaceBodyProps) {
  const Body = SURFACE_VIEWS[props.surface.kind];
  if (!Body) return null;
  return <Body {...props} />;
}

const PENDING: Record<string, string> = {
  approval: "这项操作需要单独确认。",
  config: "这项配置需要单独填写。",
};

/**
 * 消息位置的占位：弹窗类实例关闭后回到这里，仍可再次打开。
 * 占位只表达「还有一件事」，具体内容留在弹窗里。
 */
export function SurfaceSlot({
  surface,
  act,
  busy,
  onOpen,
  error,
  hideInlineRunStop,
  pendingAction,
  children,
}: SurfaceBodyProps & { onOpen: () => void; error?: string }) {
  const pending = surface.kind !== "run" && surface.phase === "pending" && surface.actions.length > 0;
  const content = surface.container === "modal" && surface.phase === "pending" ? (
    <section className="surface-placeholder" aria-label="待确认">
      <p>{PENDING[surface.kind] ?? "这项操作需要单独确认。"}</p>
      <Button id={"surface-open-" + surface.id} variant="quiet" onClick={onOpen}>
        打开确认
      </Button>
    </section>
  ) : (
    <>
      <SurfaceHost surface={surface} act={act} busy={busy} pendingAction={pendingAction} hideInlineRunStop={hideInlineRunStop}>{children}</SurfaceHost>
      {error && <p role="alert">{error}</p>}
    </>
  );
  return pending ? (
    <div className="pending-surface" id={"pending-" + surface.id} data-pending-surface={surface.id} tabIndex={-1}>
      {content}
    </div>
  ) : content;
}
