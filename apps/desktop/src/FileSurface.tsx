import { FileText } from "lucide-react";
import type { SurfaceBodyProps } from "./SurfaceHost";

/** 文件卡：展示保存信息；只在核心提供时显示打开所在目录。 */
export function FileSurface({ surface, act, busy }: SurfaceBodyProps) {
  const name = surface.payload.name ?? "文件";
  const size = surface.payload.size ?? 0;
  return (
    <section className="surface-file" aria-label="文件">
      <h4>
        <FileText size={16} aria-hidden="true" />
        {name}
      </h4>
      <p>{surface.payload.path}</p>
      <p className="surface-state">
        {surface.payload.state ?? "就绪"}
        <small>{size} 字节</small>
      </p>
      {surface.actions.some(({ id }) => id === "reveal") && (
        <button type="button" disabled={busy} onClick={() => void act("reveal")}>打开所在目录</button>
      )}
    </section>
  );
}
