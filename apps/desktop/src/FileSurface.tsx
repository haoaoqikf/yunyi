import { FileText } from "lucide-react";
import type { SurfaceBodyProps } from "./SurfaceHost";

/** 文件卡：只展示元数据，不提供打开、定位或执行能力。 */
export function FileSurface({ surface }: SurfaceBodyProps) {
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
    </section>
  );
}
