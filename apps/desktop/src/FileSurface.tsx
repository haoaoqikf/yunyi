import { Icon } from "./design-system/icons/Icon";
import { Button } from "./design-system/components/Button";
import type { SurfaceBodyProps } from "./SurfaceHost";

/** 文件卡：展示保存信息；只在核心提供时显示打开所在目录。 */
export function FileSurface({ surface, act, busy }: SurfaceBodyProps) {
  const name = surface.payload.name ?? "文件";
  const size = surface.payload.size ?? 0;
  return (
    <section className="surface-file" aria-label="文件">
      <h4 className="ds-surface-title">
        <Icon name="file" />
        {name}
      </h4>
      {surface.payload.path && surface.payload.path !== name && <p>{surface.payload.path}</p>}
      <p className="surface-detail">
        {surface.payload.state ?? "就绪"}
        <small>{size} 字节</small>
      </p>
      {surface.actions.some(({ id }) => id === "reveal") && (
        <Button className="surface-link" variant="quiet" disabled={busy} onClick={() => void act("reveal")}>打开所在目录</Button>
      )}
    </section>
  );
}
