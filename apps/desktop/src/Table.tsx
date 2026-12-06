import { useMemo, useState } from "react";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@openuidev/react-ui/Table";
import "@openuidev/react-ui/styles/table.css";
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
  const weights = useMemo(() => columns.map((_, column) => {
    const longest = rows.reduce((max, row) => Math.max(max, row[column]?.trim().length ?? 0), 0);
    return longest >= 36 ? 2.5 : 1;
  }), [columns, rows]);
  const hasProse = weights.some(weight => weight > 1);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const ordered = sort ? [...rows].sort((a, b) => {
    const { column, descending } = sort;
    const order = numeric[column]
      ? numberValue(a[column]) - numberValue(b[column])
      : collator.compare(a[column], b[column]);
    return descending ? -order : order;
  }) : rows;
  return (
    <div className="table-scroll" data-prose={hasProse || undefined}>
      <Table aria-label={label}>
        {hasProse && <colgroup>
          {weights.map((weight, index) => <col key={index} style={{width: `${weight / totalWeight * 100}%`}} />)}
        </colgroup>}
        <TableHeader>
          <TableRow>
            {columns.map((title, index) => {
              const active = sort?.column === index;
              const Icon = active
                ? sort.descending
                  ? ArrowDown
                  : ArrowUp
                : ChevronsUpDown;
              return (
                <TableHead
                  key={index}
                  scope="col"
                  align={numeric[index] ? "right" : "left"}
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
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {ordered.map((row, index) => (
            <TableRow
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
                <TableCell key={column} align={numeric[column] ? "right" : "left"}>{value}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
