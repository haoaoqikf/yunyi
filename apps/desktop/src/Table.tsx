import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";

const collator = new Intl.Collator("zh-CN", { numeric: true });

/** 可排序表格：回答组件与表格实例共用同一套排序行为。 */
export function SortableTable({
  label,
  columns,
  rows,
}: {
  label: string;
  columns: string[];
  rows: string[][];
}) {
  const [sort, setSort] = useState<{
    column: number;
    descending: boolean;
  } | null>(null);
  const ordered = sort
    ? [...rows].sort(
        (a, b) =>
          collator.compare(a[sort.column], b[sort.column]) *
          (sort.descending ? -1 : 1),
      )
    : rows;
  return (
    <div className="table-scroll">
      <table aria-label={label}>
        <thead>
          <tr>
            {columns.map((title, index) => {
              const active = sort?.column === index;
              const Icon = active
                ? sort.descending
                  ? ArrowDown
                  : ArrowUp
                : ChevronsUpDown;
              return (
                <th
                  key={index}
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
                        column: index,
                        descending: active && !sort.descending,
                      })
                    }
                  >
                    {title}
                    <Icon size={13} />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {ordered.map((row, index) => (
            <tr key={index}>
              {row.map((value, column) => (
                <td key={column}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
