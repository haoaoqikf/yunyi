import { lazy, Suspense } from "react";
import { ListOrdered, Table2 } from "lucide-react";
import type { ReplyComponent } from "./client";
import { MotionCard } from "./MotionCard";
import { SortableTable } from "./Table";

const CurveCard = lazy(() => import("./CurveCard"));

export function ReplyCard({ part }: { part: ReplyComponent }) {
  if (part.type === "linear_motion") return <MotionCard part={part} />;
  if (part.type === "curve") {
    return (
      <Suspense fallback={<p>正在加载曲线…</p>}>
        <CurveCard part={part} />
      </Suspense>
    );
  }
  if (part.type === "steps") {
    return (
      <section className="reply-card" aria-label={part.title}>
        <h3>
          <ListOrdered size={17} />
          {part.title}
        </h3>
        <ol className="steps">
          {part.items.map((item, i) => (
            <li key={i}>
              <details>
                <summary>
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  {item.label}
                </summary>
                <p>{item.detail}</p>
              </details>
            </li>
          ))}
        </ol>
      </section>
    );
  }
  return (
    <section className="reply-card" aria-label={part.title}>
      <h3>
        <Table2 size={17} />
        {part.title}
      </h3>
      <SortableTable
        label={part.title}
        columns={part.columns}
        rows={part.rows}
      />
    </section>
  );
}
