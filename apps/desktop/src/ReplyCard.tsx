import { lazy, Suspense, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  ListOrdered,
  Table2,
} from "lucide-react";
import type { ReplyComponent } from "./client";
import { MotionCard } from "./MotionCard";

const collator = new Intl.Collator("zh-CN", { numeric: true });
const CurveCard = lazy(() => import("./CurveCard"));

export function ReplyCard({ part }: { part: ReplyComponent }) {
  const [sort, setSort] = useState<{
    column: number;
    descending: boolean;
  } | null>(null);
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
  const rows = sort
    ? [...part.rows].sort(
        (a, b) =>
          collator.compare(a[sort.column], b[sort.column]) *
          (sort.descending ? -1 : 1),
      )
    : part.rows;
  return (
    <section className="reply-card" aria-label={part.title}>
      <h3>
        <Table2 size={17} />
        {part.title}
      </h3>
      <div className="table-scroll">
        <table aria-label={part.title}>
          <thead>
            <tr>
              {part.columns.map((label, i) => {
                const active = sort?.column === i;
                const Icon = active
                  ? sort.descending
                    ? ArrowDown
                    : ArrowUp
                  : ChevronsUpDown;
                return (
                  <th
                    key={i}
                    scope="col"
                    aria-sort={
                      active
                        ? sort.descending
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                  >
                    <button
                      onClick={() =>
                        setSort({
                          column: i,
                          descending: active && !sort.descending,
                        })
                      }
                    >
                      {label}
                      <Icon size={13} />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((value, j) => (
                  <td key={j}>{value}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
