import { Table2 } from "lucide-react";
import { SortableTable } from "./Table";
import type { SurfaceBodyProps } from "./SurfaceHost";

/** 表格实例：行数据来自核心的本地查询，排序只是视图状态。 */
export function TableSurface({ surface }: SurfaceBodyProps) {
  const title = surface.payload.title ?? "表格";
  const columns = surface.payload.columns ?? [];
  const rows = surface.payload.rows ?? [];
  return (
    <section className="surface-table" aria-label={title}>
      <h4>
        <Table2 size={16} aria-hidden="true" />
        {title}
      </h4>
      <SortableTable label={title} columns={columns} rows={rows} />
      {surface.payload.truncated && (
        <p className="surface-state">
          <small>只显示前 20 行</small>
        </p>
      )}
    </section>
  );
}
