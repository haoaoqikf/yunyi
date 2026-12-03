import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";

const collator = new Intl.Collator("zh-CN", { numeric: true });
const writtenNumber = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;

function numberValue(value: string) {
  return Number(value.trim().replaceAll(",", ""));
}

/** 可排序表格：回答组件、面板与表格实例共用同一套排序行为。 */
export function SortableTable({
  label,
  columns,
  rows,
  onSelect,
}: {
  label: string;
  columns: string[];
  rows: string[][];
  onSelect?: (row: string[]) => void;
}) {
  const [sort, setSort] = useState<{
    column: number;
    descending: boolean;
  } | null>(null);
  const numeric = useMemo(() => columns.map((_, column) =>
    rows.length > 0 && rows.every((row) => writtenNumber.test(row[column]?.trim() ?? ""))),
  [columns, rows]);
  const ordered = sort ? [...rows].sort((a, b) => {
    const { column, descending } = sort;
    const order = numeric[column]
      ? numberValue(a[column]) - numberValue(b[column])
      : collator.compare(a[column], b[column]);
    return descending ? -order : order;
  }) : rows;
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
                  data-numeric={numeric[index]}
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
            <tr
              key={index}
              className={onSelect ? "selectable" : undefined}
              tabIndex={onSelect ? 0 : undefined}
              onClick={onSelect ? () => onSelect(row) : undefined}
              onKeyDown={
                onSelect
                  ? (event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      onSelect(row);
                    }
                  : undefined
              }
            >
              {row.map((value, column) => (
                <td key={column} data-numeric={numeric[column]}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
