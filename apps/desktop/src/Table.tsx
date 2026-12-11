import { Button } from "./design-system/components/Button";
import { Disclosure } from "./design-system/components/Disclosure";
import { useMemo, useState } from "react";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "./design-system/components/Table";
import "./sortable-table.css";
import { ArrowDown, ArrowUp, ChevronRight, ChevronsUpDown } from "lucide-react";

const collator = new Intl.Collator("zh-CN", { numeric: true });
const parenthesizedUnit = /^(.*?)([（(][^（）()]{1,8}[）)])$/u;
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
  const prose = useMemo(() => columns.map((_, column) =>
    rows.some(row => (row[column]?.trim().length ?? 0) >= 36)), [columns, rows]);
  const hasProse = prose.some(Boolean);
  const compact = columns.length > 3 || (columns.length === 3 &&
    rows.some(row => row.slice(1).some(value => (value?.trim().length ?? 0) >= 9)));
  const leadingMetric = numeric.findIndex((value, index) => index > 0 && value);
  function toggleSort(index: number) {
    setSort(current => ({column:index, descending:current?.column === index && !current.descending}));
  }
  // 说明列优先；数值列比普通短文本多保留一些空间给字段名、单位和排序图标。
  const weights = prose.map((isProse, column) => isProse ? 2.7 : numeric[column] ? 1.35 : 1);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const ordered = sort ? [...rows].sort((a, b) => {
    const { column, descending } = sort;
    const order = numeric[column]
      ? numberValue(a[column]) - numberValue(b[column])
      : collator.compare(a[column], b[column]);
    return descending ? -order : order;
  }) : rows;
  return (
    <div className="table-scroll @container" data-prose={hasProse || undefined}>
      <div className={compact ? "@max-record:hidden" : undefined}><Table aria-label={label}>
        {hasProse && <colgroup>
          {weights.map((weight, index) => <col key={index} style={{width: `${weight / totalWeight * 100}%`}} />)}
        </colgroup>}
        <TableHeader>
          <TableRow>
            {columns.map((title, index) => {
              const active = sort?.column === index;
              const withUnit = numeric[index] ? parenthesizedUnit.exec(title) : null;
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
                  <Button variant="bare"
                    aria-label={title}
                    onClick={() => toggleSort(index)}
                  >
                    <span className="sortable-heading-caption">
                      {withUnit ? <>{withUnit[1]}<wbr /><span className="sortable-heading-unit">{withUnit[2]}</span></> : title}
                    </span>
                    <Icon size={13} aria-hidden="true" />
                  </Button>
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
      </Table></div>
      {compact && <section className="compact-table-records hidden @max-record:block" aria-label={label}>
        <div className="compact-table-controls">
        <Disclosure className="compact-table-sort" label={<>排序{sort ? `：${columns[sort.column]}（${sort.descending ? "降序" : "升序"}）` : ""}</>}>
          <div aria-label="排序字段">
            {columns.map((title, index) => <Button variant="bare" type="button" key={index}
              aria-pressed={sort?.column === index} onClick={() => toggleSort(index)}>{title}</Button>)}
          </div>
        </Disclosure>
        {leadingMetric > 0 && <p className="compact-table-metric-heading">{columns[leadingMetric]}</p>}
        </div>
        <ol>
          {ordered.map(row => <li key={rows.indexOf(row)}>
            <Disclosure className="compact-table-record" indicator={false} label={<>
                <strong>{row[0] || "—"}</strong>
                {leadingMetric > 0 && <span className="compact-table-summary-value" aria-label={`${columns[leadingMetric]}：${row[leadingMetric]}`}>{row[leadingMetric]}</span>}
                <ChevronRight size={14} aria-hidden="true" />
              </>}>
              <dl>{columns.slice(1).map((title, index) => <div key={index}>
                <dt>{title}</dt><dd>{row[index + 1] || "—"}</dd>
              </div>)}</dl>
              {onSelect && <Button variant="bare" type="button" className="compact-table-select" onClick={() => onSelect(row)}>
                选择这条记录
              </Button>}
            </Disclosure>
          </li>)}
        </ol>
      </section>}
    </div>
  );
}
