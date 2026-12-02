import { lazy, Suspense } from "react";
import type { Chart } from "./client";
import type { SurfaceBodyProps } from "./SurfaceHost";

const DailyChart = lazy(() => import("./Chart"));

/** 图表实例：与同一条回答引用同一份查询结果，覆盖不足的日期标为无数据。 */
export function ChartSurface({ surface }: SurfaceBodyProps) {
  const days = surface.payload.days;
  if (!days?.length) return null;
  const chart: Chart = { type: "bar", days };
  return (
    <section
      className="surface-chart"
      aria-label={surface.payload.title ?? "统计图"}
    >
      <Suspense fallback={<p>正在加载图表…</p>}>
        <DailyChart chart={chart} />
      </Suspense>
    </section>
  );
}
